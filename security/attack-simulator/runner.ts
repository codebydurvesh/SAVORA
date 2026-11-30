import { AccountManager } from './accounts';
import { isSelected, type CliArgs } from './args';
import { bold, dim, gray, green, red, yellow } from './ansi';
import { ATTACKS, EXECUTION_ORDER, NO_ACCOUNT_ATTACKS } from './attacks';
import { probeEmail, type RunContext } from './attacks/helpers';
import { getDef } from './catalogue';
import { MAX_RETRY_WAIT_SEC, type Timings } from './config';
import { CONTRACT } from './contract';
import type { AdminEvidence } from './evidence';
import { GuardError } from './guard';
import { BudgetExceededError, type HttpClient } from './http';
import { progressLine } from './report/console';
import { mergeByAttack } from './score';
import type { AttackDef, AttackResult, CollateralCheck } from './types';
import { applyUpstreamImpact, notRunResult, trafficSince, type ClearState, type UpstreamGuard } from './upstream';
import { applyRefVerification } from './verdict';

/** API mode: account setup, warm-up, the attack suites in budget order, evidence verification and clean-up. */

export interface ApiRunInput {
  http: HttpClient;
  admin: AdminEvidence | null;
  accounts: AccountManager;
  args: CliArgs;
  timings: Timings;
  target: URL;
  nextVersion: string | null;
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Polled between attacks (Ctrl+C). */
  isAborted?: () => boolean;
  /** Hosting-platform firewall pauses (upstream.ts). Without it, platform refusals still make attacks INCONCLUSIVE. */
  upstream?: UpstreamGuard | null;
}

export interface ApiRunOutput {
  results: AttackResult[];
  collateral: CollateralCheck[];
  stuffingRan: boolean;
  /** Fatal setup problem (the run could not start); results are empty. */
  fatal?: string;
  accountsCreated: number;
  accountsDeleted: number;
  cleanupVerified: boolean;
  adminFeedCalls: number;
}

const RETRY_SUITES = new Set(['injection', 'xss', 'access', 'config', 'abuse']);
/** Never repeated: the credential-stuffing cap (MAX_STUFFING_ATTEMPTS) is a promise per run, not per try. */
const NEVER_RERUN = new Set(['AT-AUTH-02']);

/**
 * May an attack the platform refused be re-run once the block lifts? Only when the re-run starts from a clean state:
 * either SAVORA saw none of it (every response was a platform refusal), or the suite is stateless (the same suites the
 * Retry-After retry repeats). A half-seen brute force or session test is left INCONCLUSIVE instead.
 */
export function mayRerunAfterPlatformBlock(def: Pick<AttackDef, 'id' | 'suite'>, upstream: { refused: number; of: number } | undefined): boolean {
  if (!upstream || NEVER_RERUN.has(def.id)) return false;
  const savoraSawNothing = upstream.of > 0 && upstream.refused >= upstream.of;
  return savoraSawNothing || RETRY_SUITES.has(def.suite);
}

export function selectedAttacks(args: Pick<CliArgs, 'only' | 'skip'>): string[] {
  return EXECUTION_ORDER.filter((id) => isSelected(args, id, getDef(id).suite));
}

export function collateralFrom(results: readonly AttackResult[]): CollateralCheck[] {
  return mergeByAttack(results)
    .filter((r) => r.suite === 'collateral' && r.verdict !== 'SKIPPED')
    .map((r) => ({
      name: r.name,
      passed: r.verdict === 'BLOCKED' || r.verdict === 'MITIGATED',
      inconclusive: r.verdict === 'INCONCLUSIVE',
      detail: `${r.actual}${r.notes[0] ? ` - ${r.notes[0]}` : ''}`,
    }));
}

/** Runs one attack function and turns hosting-platform refusals during it into INCONCLUSIVE (upstream.ts). */
async function runAttackOnce(ctx: RunContext, def: AttackDef): Promise<AttackResult> {
  const before = ctx.http.stats;
  const result = await ATTACKS[def.id](ctx, def);
  const d = trafficSince(ctx.http.stats, before);
  return applyUpstreamImpact(result, { refused: d.upstream, of: d.responses, source: d.source ?? 'hosting platform' });
}

async function clearOfPlatformBlock(guard: UpstreamGuard | null | undefined, purpose: 'attacks' | 'clean-up' = 'attacks'): Promise<ClearState> {
  return guard ? guard.ensureClear(purpose) : 'clear';
}

async function warmUp(ctx: RunContext): Promise<void> {
  ctx.log(dim('  warming up the dev server (first requests compile routes)...'));
  for (const p of ['/', '/login', '/signup', '/recipes', CONTRACT.paths.health, `${CONTRACT.paths.recipes}?limit=1`]) {
    await ctx.http.get(p).catch(() => undefined);
  }
  // Empty bodies fail zod validation before any limiter, so these cost no lockout budget.
  await ctx.http.post(CONTRACT.paths.login, {}, { attack: true }).catch(() => undefined);
  await ctx.http.post(CONTRACT.paths.register, {}, { attack: true }).catch(() => undefined);
  // Warm the shield-block path (/api/security/blocked compiles on first use) and take a warm latency baseline.
  const shape = { email: { $ne: 'warm-up' }, password: 'warm-up' };
  await ctx.http.post(CONTRACT.paths.login, shape, { attack: true }).catch(() => undefined);
  const second = await ctx.http.post(CONTRACT.paths.login, shape, { attack: true }).catch(() => null);
  ctx.controls.blockedBaselineMs = second ? second.latencyMs : 0;
}

async function setupAccounts(ctx: RunContext): Promise<string | null> {
  const roles = ['victim', 'bystander', 'enum-probe', 'sess-probe'] as const;
  for (const role of roles) {
    const account = await ctx.accounts.register(role);
    if (!account.registered) {
      const r = account.registerResult;
      const msg = (r?.json as { message?: string } | null)?.message ?? r?.error ?? 'no response';
      return `could not create the ${role} test account: HTTP ${r?.status ?? 0} ${msg}${r?.retryAfterSec ? ` (Retry-After ${r.retryAfterSec}s: wait for the shield cool-down)` : ''}`;
    }
    if (role === 'victim') ctx.victim = account;
    if (role === 'bystander') ctx.bystander = account;
    if (role === 'enum-probe') ctx.enumProbe = account;
    if (role === 'sess-probe') ctx.sessProbe = account;
  }
  return null;
}

export async function runApiMode(input: ApiRunInput): Promise<ApiRunOutput> {
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const { accounts } = input;
  const selected = selectedAttacks(input.args);
  const out: ApiRunOutput = { results: [], collateral: [], stuffingRan: false, accountsCreated: 0, accountsDeleted: 0, cleanupVerified: true, adminFeedCalls: 0 };
  if (selected.length === 0) return { ...out, fatal: 'no attack matches --only / --skip' };

  const placeholder = (role: string) => accounts.create(role);
  const ctx: RunContext = {
    http: input.http,
    accounts,
    admin: input.admin,
    args: input.args,
    timings: input.timings,
    target: input.target,
    https: input.target.protocol === 'https:',
    log: input.log,
    verbose: input.args.verbose,
    sleep,
    startedAt: new Date(),
    victim: placeholder('victim'),
    bystander: placeholder('bystander'),
    enumProbe: placeholder('enum-probe'),
    sessProbe: placeholder('sess-probe'),
    probeEmail: probeEmail('inj-probe'),
    controls: { loginWorks: null, loginResult: null, blockedBaselineMs: 0 },
    recipeId: null,
    stuffingRan: false,
    storedComments: [],
    nextVersion: input.nextVersion,
    cache: new Map(),
  };

  const guard = input.upstream ?? null;

  try {
    if (input.admin) await input.admin.login();
    await warmUp(ctx);

    const needAccounts = selected.some((id) => !NO_ACCOUNT_ATTACKS.has(id));
    if (needAccounts) {
      ctx.log(dim('  creating synthetic test accounts (*@savora.test)...'));
      const beforeSetup = ctx.http.stats;
      let problem = await setupAccounts(ctx);
      if (problem && trafficSince(ctx.http.stats, beforeSetup).upstream > 0) {
        if ((await clearOfPlatformBlock(guard)) === 'lifted') {
          ctx.log(dim('  retrying the account setup now that the platform block lifted...'));
          problem = await setupAccounts(ctx);
        }
        if (problem) problem += ' (refused by the hosting platform firewall, not by SAVORA: wait a few minutes and run again)';
      }
      if (problem) return { ...out, fatal: problem, ...(await finishCleanup(ctx, guard)) };
      // Positive control for every injection verdict: the REAL owner can log in with the real password.
      let login = await accounts.login(ctx.victim);
      if (login.upstream && (await clearOfPlatformBlock(guard)) === 'lifted') login = await accounts.login(ctx.victim);
      ctx.controls.loginResult = login;
      ctx.controls.loginWorks = login.status === 200 && ctx.victim.jar.has(CONTRACT.cookies.access);
      ctx.log(ctx.controls.loginWorks ? green('  positive control OK: the victim can log in with the right password') : yellow(`  positive control FAILED (login -> ${login.status}): injection verdicts will be INCONCLUSIVE`));
    }
    const recipes = await ctx.http.get(`${CONTRACT.paths.recipes}?limit=1`);
    const first = (recipes.json as { data?: { recipes?: { _id?: string }[] } } | null)?.data?.recipes?.[0];
    ctx.recipeId = typeof first?._id === 'string' ? first._id : null;

    let n = 0;
    /** The previous attack was refused by the platform: check (one health probe) before sending the next one. */
    let suspect = false;
    let stopped = false;
    for (let i = 0; i < selected.length; i++) {
      const id = selected[i];
      if (input.isAborted?.()) {
        input.log(yellow('  aborted by the operator: skipping the remaining attacks, cleaning up...'));
        break;
      }
      const def = getDef(id);
      if (suspect) {
        suspect = false;
        if ((await clearOfPlatformBlock(guard)) === 'stuck') {
          stopNotRun(out, selected.slice(i), guard, input.log);
          stopped = true;
          break;
        }
      }
      n++;
      let result: AttackResult;
      let stuck = false;
      try {
        result = await runAttackOnce(ctx, def);
        if (result.verdict === 'INCONCLUSIVE' && !result.evidence.upstream && RETRY_SUITES.has(def.suite) && result.evidence.retryAfterSec && result.evidence.retryAfterSec <= MAX_RETRY_WAIT_SEC) {
          input.log(dim(`  ${id}: rate limited (Retry-After ${result.evidence.retryAfterSec}s), waiting and retrying once...`));
          await sleep((result.evidence.retryAfterSec + 1) * 1000);
          const again = await runAttackOnce(ctx, def);
          again.notes = [...again.notes, 'Re-run once after waiting out Retry-After.'];
          result = again;
        }
        if (result.evidence.upstream) {
          // Whole site blocked for this IP? Then pause, and re-run this attack once the block lifts. If only this
          // attack's own requests were refused (an edge rule on the payload), a re-run would be refused the same way.
          const state = await clearOfPlatformBlock(guard);
          if (state === 'lifted' && mayRerunAfterPlatformBlock(def, result.evidence.upstream)) {
            input.log(dim(`  ${id}: re-running once now that the platform lets this IP through again...`));
            const again = await runAttackOnce(ctx, def);
            again.notes = [...again.notes, 'Re-run once after the hosting platform firewall block lifted.'];
            result = again;
            suspect = !!again.evidence.upstream;
          } else if (state === 'lifted') {
            result = { ...result, notes: [...result.notes, 'Not re-run: SAVORA had already seen part of this attack, so a second run would not start from a clean state (or would exceed a per-run cap).'] };
          } else if (state === 'stuck') {
            stuck = true;
          }
        }
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          input.log(red(bold(`  ${err.message}`)));
          out.results.push(errorResult(id, `request budget exceeded: ${err.message}`));
          break;
        }
        const msg = err instanceof GuardError ? `guard refused: ${err.message}` : `internal error: ${(err as Error).message}`;
        if (input.args.verbose) input.log(gray((err as Error).stack ?? msg));
        result = errorResult(id, msg);
      }
      out.results.push(result);
      input.log(progressLine(n, selected.length, result));
      if (input.args.verbose) {
        input.log(gray(`        actual: ${result.actual}`));
        for (const note of result.notes) input.log(gray(`        note:   ${note}`));
      }
      if (stuck) {
        stopNotRun(out, selected.slice(i + 1), guard, input.log);
        stopped = true;
        break;
      }
    }
    if (stopped) input.log(yellow('  The run stopped early because of the platform block. Nothing above is a SAVORA failure; re-run later or use the local simulator.'));
    out.stuffingRan = ctx.stuffingRan;
  } catch (err) {
    out.fatal = `API run aborted: ${(err as Error).message}`;
  }

  const fin = await finishCleanup(ctx, guard);
  Object.assign(out, fin);

  out.adminFeedCalls = input.admin?.feedCalls ?? 0;
  out.collateral = collateralFrom(out.results);
  return out;
}

function errorResult(id: string, message: string): AttackResult {
  const def = getDef(id);
  return {
    id,
    name: def.name,
    suite: def.suite,
    owasp: def.owasp,
    severity: def.severity,
    mode: 'api',
    verdict: 'INCONCLUSIVE',
    layer: def.layer,
    payload: def.payload,
    expected: def.expected,
    actual: 'not completed',
    notes: [message],
    evidence: {},
    durationMs: 0,
  };
}

/** Remaining attacks after the platform kept blocking this IP: reported as not run, never sent. */
function stopNotRun(out: ApiRunOutput, rest: readonly string[], guard: UpstreamGuard | null, log: (line: string) => void): void {
  const source = guard?.lastStuckSource ?? 'hosting platform';
  for (const id of rest) out.results.push(notRunResult(getDef(id), 'api', source, guard?.waitedSec ?? 0));
  if (rest.length > 0) log(yellow(`  ${rest.length} remaining attack(s) not sent: the hosting platform is still blocking this IP.`));
}

/** Always runs: deletes whatever is left (also when COL-04 was not selected or the run crashed). */
async function finishCleanup(ctx: RunContext, guard: UpstreamGuard | null = null): Promise<Pick<ApiRunOutput, 'accountsCreated' | 'accountsDeleted' | 'cleanupVerified'>> {
  const created = ctx.accounts.accounts.filter((a) => a.registered).length;
  const stillThere = ctx.accounts.accounts.filter((a) => a.registered && !a.deleted);
  if (stillThere.length > 0) {
    // The platform blocked this IP during the run: wait for the block to lift first, so no test account is left behind.
    if (guard && ctx.http.stats.upstream > 0) await clearOfPlatformBlock(guard, 'clean-up').catch(() => 'stuck');
    ctx.log(dim(`  clean-up: deleting ${stillThere.length} remaining test account(s)...`));
    const before = ctx.http.stats;
    const { failed } = await ctx.accounts.cleanupAll();
    if (failed.length > 0) {
      ctx.log(red(`  clean-up incomplete: ${failed.join('; ')}  (run: npm run attack:sim -- --cleanup)`));
      if (trafficSince(ctx.http.stats, before).upstream > 0) {
        ctx.log(yellow('  The hosting platform firewall refused the clean-up, not SAVORA. Wait a few minutes, then run the clean-up command above (prod: simulate-attack.prod.bat api --cleanup).'));
      }
    }
  }
  const deleted = ctx.accounts.accounts.filter((a) => a.registered && a.deleted).length;
  return { accountsCreated: created, accountsDeleted: deleted, cleanupVerified: deleted === created };
}

/**
 * Looks every shield-block reference (visual and API results alike) up in the Security Center feed with ONE bulk call and
 * records whether each attack's refs were found. Without admin evidence the refs stay "unverified".
 */
export async function verifyReferences(results: readonly AttackResult[], admin: AdminEvidence | null, settleMs: number, log: (line: string) => void): Promise<AttackResult[]> {
  const refs = results.flatMap((r) => (r.evidence.refs ?? []).filter(Boolean));
  if (!admin?.available || refs.length === 0) return [...results];
  log(dim(`  verifying ${new Set(refs).size} event reference(s) in the Security Center feed...`));
  const found = await admin.verifyRefs(refs, settleMs);
  return results.map((r) => {
    const mine = r.evidence.refs ?? [];
    if (mine.length === 0) return r;
    return applyRefVerification(r, found ? mine.every((x) => found.get(x) === true) : null);
  });
}
