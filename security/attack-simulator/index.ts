/**
 * SAVORA ethical attack simulator: entry point.
 *
 *   npm run attack:sim            visual (headed browser) then API attacks
 *   npm run attack:sim:api        API attacks only
 *   npm run attack:sim:visual     browser demo only
 *   simulate-attack.bat           the same, with dev-server start-up and the report opened at the end
 *
 * Runs as CommonJS under tsx: no top-level await, no import.meta.
 */
import { join } from 'node:path';
import { AccountManager } from './accounts';
import { bold, cyan, dim, gray, green, red, yellow } from './ansi';
import { parseArgs, USAGE, type CliArgs } from './args';
import { DEFAULT_TARGET, REQUEST_BUDGET, TOOL_NAME, COOLDOWN_SEC, reportsDirFor, timingsFor } from './config';
import { CONTRACT } from './contract';
import { adminCredsFrom, loadProjectEnv, readNextVersion, simSettings } from './env';
import { AdminEvidence } from './evidence';
import { checkTarget, verifyResolution } from './guard';
import { HttpClient, RequestBudget } from './http';
import { renderConsole } from './report/console';
import { openInBrowser, writeReports } from './report/files';
import { collateralFrom, runApiMode, selectedAttacks, verifyReferences } from './runner';
import { exitCodeFor, summarise } from './score';
import { cooldownRemainingSec, readState, writeState, type SimState } from './state';
import { newRunId } from './secrets';
import type { AttackResult, RunReport } from './types';
import { bannerText, consentCountdown, printDisclaimer, section } from './ui';
import { runVisualMode, selectedScenes } from './visual/runner';

const write = (s: string): void => {
  process.stdout.write(s);
};
const out = (line = ''): void => write(`${line}\n`);

type Phase = 'pre' | 'running' | 'done';
let phase: Phase = 'pre';
let aborted = false;

function installSigint(): void {
  process.on('SIGINT', () => {
    if (phase === 'pre' || aborted) {
      out(red('\nAborted.'));
      process.exit(130);
    }
    aborted = true;
    out(yellow('\nCtrl+C: finishing the current step, then deleting the test accounts (press again to force quit)...'));
  });
}

async function countdownWait(seconds: number): Promise<void> {
  for (let s = seconds; s > 0; s--) {
    if (process.stdout.isTTY) write(`\r  ${cyan('Shield cool-down from the previous run (the defence working)')}: ${s}s left   `);
    else if (s % 30 === 0 || s === seconds) out(`  shield cool-down: ${s}s left`);
    await new Promise((r) => setTimeout(r, 1000));
    if (aborted) break;
  }
  if (process.stdout.isTTY) write(`\r${' '.repeat(78)}\r`);
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    out(red(`error: ${parsed.error}`));
    out('');
    out(USAGE);
    return 2;
  }
  const args: CliArgs = parsed.args;
  if (args.help) {
    out(USAGE);
    return 0;
  }
  installSigint();

  const cwd = process.cwd();
  const projectEnv = loadProjectEnv(cwd);
  const settings = simSettings(projectEnv);

  out(bannerText());

  // ---- 1. Ethics guard: refuse anything that is not our own system -----------------------------------------------
  const targetRaw = args.target ?? settings.ATTACK_SIM_TARGET ?? DEFAULT_TARGET;
  const check = checkTarget(targetRaw, settings);
  if (!check.ok) {
    out(red(bold('REFUSED: ')) + check.reason);
    out(gray("The simulator only ever attacks the project's own system (localhost / 127.0.0.1 / ::1 or ATTACK_SIM_ALLOWED_HOSTS)."));
    return 2;
  }
  const resolution = await verifyResolution(check);
  if (!resolution.ok) {
    out(red(bold('REFUSED: ')) + resolution.reason);
    return 2;
  }
  const origin = check.origin;

  // ---- 2. Plumbing ------------------------------------------------------------------------------------------------
  const timings = timingsFor(args.fast);
  const reportsDir = reportsDirFor(cwd, args.outDir);
  const stateFile = join(reportsDir, '.sim-state.json');
  const store = { file: stateFile, state: readState(stateFile) as SimState };
  const budget = new RequestBudget(REQUEST_BUDGET);
  const log = (line: string): void => out(line);
  const http = new HttpClient({
    target: check.url,
    allowlist: check.allowlist,
    budget,
    paceMs: timings.paceMs,
    timeoutMs: timings.requestTimeoutMs,
    pinned: resolution.addresses,
    verbose: args.verbose,
    log: (l) => out(gray(l)),
  });
  const runId = newRunId();
  const makeManager = (): AccountManager => new AccountManager({ http, store, runId, log });

  // ---- 3. Is the app up? -------------------------------------------------------------------------------------------
  const health = await http.get(CONTRACT.paths.health, { timeoutMs: 10_000 });
  if (health.status !== 200) {
    out(red(bold('Server not reachable: ')) + `${origin}${CONTRACT.paths.health} answered ${health.status || health.error || 'nothing'}.`);
    out(gray('Start the app first (npm run dev), or use simulate-attack.bat which starts it for you.'));
    http.destroy();
    return 3;
  }

  // ---- 4. --cleanup (nothing is attacked: only throw-away *@savora.test accounts are deleted) --------------------------
  if (args.cleanup) {
    if (store.state.accounts.length === 0) out(green('No leftover test accounts: nothing to clean up.'));
    else {
      out(yellow(`Deleting ${store.state.accounts.length} leftover test account(s) from an earlier run...`));
      const res = await makeManager().cleanupStored([...store.state.accounts]);
      out(res.failed.length === 0 ? green(`  deleted ${res.deleted}; nothing left behind.`) : red(`  could not delete: ${res.failed.join('; ')}`));
    }
    http.destroy();
    return 0;
  }

  // ---- 5. Consent -----------------------------------------------------------------------------------------------------
  const creds = args.noAdmin ? null : adminCredsFrom({ SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL ?? projectEnv.SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD ?? projectEnv.SEED_ADMIN_PASSWORD });
  printDisclaimer(write, { target: origin, mode: args.mode, remote: !check.loopback, adminEvidence: !!creds });
  await consentCountdown({ yes: args.yes, remote: !check.loopback, write, isTty: !!process.stdout.isTTY });

  // Crash recovery: accounts left behind by an earlier run are deleted first (after the consent step, before any attack).
  if (store.state.accounts.length > 0) {
    out(yellow(`Found ${store.state.accounts.length} leftover test account(s) from an earlier run: deleting them first...`));
    const res = await makeManager().cleanupStored([...store.state.accounts]);
    out(res.failed.length === 0 ? green(`  deleted ${res.deleted}; nothing left behind.`) : red(`  could not delete: ${res.failed.join('; ')}`));
  }

  const cool = args.noWait ? 0 : cooldownRemainingSec(store.state, Date.now(), origin, COOLDOWN_SEC);
  if (cool > 0) {
    out(yellow(`The previous run tripped the shield's IP failure budget. Waiting ${cool}s so this run starts clean (use --no-wait to skip).`));
    await countdownWait(cool);
  }

  // ---- 6. Run -----------------------------------------------------------------------------------------------------------
  phase = 'running';
  const startedAt = new Date();
  const results: AttackResult[] = [];
  const runVisual = args.mode === 'visual' || args.mode === 'all';
  const runApi = args.mode === 'api' || args.mode === 'all';
  const managers: AccountManager[] = [];
  let stuffingRan = false;
  let fatal: string | undefined;
  const nextVersion = readNextVersion(cwd);

  let admin: AdminEvidence | null = null;
  if (creds && (runVisual || runApi)) {
    const adminHttp = new HttpClient({
      target: check.url,
      allowlist: check.allowlist,
      budget,
      paceMs: timings.paceMs,
      timeoutMs: timings.requestTimeoutMs,
      pinned: resolution.addresses,
      verbose: args.verbose,
      log: (l) => out(gray(l)),
      readOnly: true,
      adminEmail: creds.email,
    });
    admin = new AdminEvidence(adminHttp, creds, log);
  }

  if (runVisual) {
    const scenes = selectedScenes(args);
    out(section(`VISUAL MODE  -  ${scenes.length} scenes in a real browser`));
    const manager = makeManager();
    managers.push(manager);
    const v = await runVisualMode({ http, accounts: manager, args, target: check.url, allowlist: check.allowlist, adminCreds: creds, log, isAborted: () => aborted });
    results.push(...v.results);
    if (v.fatal) {
      out(red(`Visual mode could not run: ${v.fatal}`));
      if (args.mode === 'visual') fatal = v.fatal;
    }
  }

  if (runApi && !aborted) {
    const attacks = selectedAttacks(args);
    out(section(`API MODE  -  ${attacks.length} attacks`));
    const manager = makeManager();
    managers.push(manager);
    if (admin && !admin.available) await admin.login();
    const api = await runApiMode({ http, admin, accounts: manager, args, timings, target: check.url, nextVersion, log, isAborted: () => aborted });
    results.push(...api.results);
    stuffingRan = api.stuffingRan;
    if (api.fatal) {
      out(red(`API mode problem: ${api.fatal}`));
      fatal = api.fatal;
    }
  }

  // Look every shield reference up in the Security Center feed (visual and API results alike).
  if (admin && !admin.available && results.some((r) => (r.evidence.refs ?? []).length > 0)) await admin.login();
  const verified = await verifyReferences(results, admin, timings.feedSettleMs, log);
  results.length = 0;
  results.push(...verified);

  // ---- 7. Report ----------------------------------------------------------------------------------------------------------
  const created = managers.reduce((n, m) => n + m.accounts.filter((a) => a.registered).length, 0);
  const deleted = managers.reduce((n, m) => n + m.accounts.filter((a) => a.registered && a.deleted).length, 0);
  const leftover = store.state.accounts.length;
  const summary = summarise(results);
  const finishedAt = new Date();
  const report: RunReport = {
    meta: {
      runId,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      target: origin,
      mode: args.mode,
      nextVersion,
      nodeVersion: process.version,
      requestsSent: budget.used,
      requestBudget: REQUEST_BUDGET,
      adminEvidence: !!admin?.available,
      shieldModeNote: args.layers ? 'Target runs with SHIELD_MODE=monitor: layers 1-2 only log, so layers 3-7 (schemas, auth, escaping) did the stopping.' : undefined,
      accountsCreated: created,
      accountsDeleted: deleted,
      cleanupVerified: created === deleted && leftover === 0,
      tool: TOOL_NAME,
    },
    results,
    collateral: collateralFrom(results),
    summary,
  };

  if (results.length > 0) {
    out(renderConsole(report));
    const files = writeReports(report, reportsDir, finishedAt);
    out(`  ${bold('HTML report')}: ${files.htmlPath}`);
    out(`  ${bold('JSON report')}: ${files.jsonPath}`);
    out(`  ${dim('Latest copies')}: ${files.latestHtml}`);
    if (!args.noOpen) {
      openInBrowser(files.latestHtml);
      out(dim('  (opening the report in your browser)'));
    }
  } else if (!fatal) {
    out(yellow('No attack matched the selection (--only / --skip).'));
  }

  if (leftover > 0) out(red(bold(`\n${leftover} test account(s) could not be deleted. Run: npm run attack:sim -- --cleanup`)));
  writeState(stateFile, { ...store.state, lastRun: { endedAt: finishedAt.toISOString(), mode: args.mode, target: origin, heavy: stuffingRan } });
  http.destroy();
  phase = 'done';

  if (fatal && results.length === 0) return 3;
  if (summary.vulnerable > 0) {
    out(red(bold(`\nResult: ${summary.vulnerable} VULNERABLE finding(s): see the report.`)));
  } else if (results.length > 0) {
    out(green(bold('\nResult: no attack succeeded. Defences held, other users were not affected.')));
  }
  return exitCodeFor(summary);
}

main()
  .then((code) => {
    process.exitCode = code;
    setTimeout(() => process.exit(code), 4000).unref();
  })
  .catch((err: unknown) => {
    process.stderr.write(`${red('Fatal error:')} ${(err as Error).stack ?? String(err)}\n`);
    process.exitCode = 3;
    setTimeout(() => process.exit(3), 2000).unref();
  });
