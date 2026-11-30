import type { Account, AccountManager } from '../accounts';
import type { CliArgs } from '../args';
import { MAX_RETRY_WAIT_SEC, type Timings } from '../config';
import { CONTRACT } from '../contract';
import { getDef } from '../catalogue';
import type { AdminEvidence } from '../evidence';
import { CookieJar, type HttpClient, type HttpResult, type RequestSpec } from '../http';
import { generatePassword, randomId, syntheticName } from '../secrets';
import type { AttackDef, AttackResult, Evidence, Verdict } from '../types';
import { combineEvaluations, evaluateBlocked, sessionCookieIssued, type EvaluateOptions, type Evaluation } from '../verdict';

/** Everything an attack needs. Built once by the runner. */
export interface RunContext {
  http: HttpClient;
  accounts: AccountManager;
  admin: AdminEvidence | null;
  args: CliArgs;
  timings: Timings;
  target: URL;
  https: boolean;
  log: (line: string) => void;
  verbose: boolean;
  sleep: (ms: number) => Promise<void>;
  startedAt: Date;
  victim: Account;
  bystander: Account;
  enumProbe: Account;
  sessProbe: Account;
  /** Shared synthetic email for password-field injection probes (one pair, one distinct failing account at most). */
  probeEmail: string;
  controls: {
    /** The victim could log in with the right password through its owner jar: the login endpoint works. */
    loginWorks: boolean | null;
    /** The response of that control login (cookie flag audit). */
    loginResult: HttpResult | null;
    /** Latency of an already-warm shield-blocked request (baseline for time-based injection checks). */
    blockedBaselineMs: number;
  };
  /** First recipe id of the catalogue (for comments, CSRF and favourites). */
  recipeId: string | null;
  /** The credential-stuffing attack ran (decides whether the next run needs a cool-down). */
  stuffingRan: boolean;
  /** Names of comment texts the run stored (for the post-cleanup check). */
  storedComments: string[];
  /** Installed Next.js version (local node_modules), recorded in the report. */
  nextVersion: string | null;
  /** Memo for probes shared by two attacks (AUTH-03 / AUTH-04 use the same eight requests). */
  cache: Map<string, unknown>;
}

export type AttackFn = (ctx: RunContext, def: AttackDef) => Promise<AttackResult>;

/** Selected response headers only: never Set-Cookie. */
const SHOWN_HEADERS = ['x-shield-ref', 'retry-after', 'content-type', 'cache-control', 'location', 'www-authenticate', 'x-frame-options', 'allow'];

export function pickHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of SHOWN_HEADERS) if (headers[h]) out[h] = headers[h].slice(0, 160);
  return out;
}

export function requestLine(res: HttpResult): string {
  const target = res.path.length > 70 ? `${res.path.slice(0, 67)}...` : res.path;
  return `${res.method} ${target} -> ${res.status || res.error} (${res.latencyMs} ms)`;
}

export function evidenceFrom(res: HttpResult | null, extra: Partial<Evidence> = {}): Evidence {
  if (!res) return { ...extra };
  return {
    status: res.status,
    ref: res.ref ?? undefined,
    latencyMs: res.latencyMs,
    sessionCookie: sessionCookieIssued(res.setCookies),
    retryAfterSec: res.retryAfterSec,
    headers: pickHeaders(res.headers),
    ...extra,
  };
}

/**
 * Event references of shield BLOCKS (403 / 413). Only these are verified against the admin feed: the blocked route logs
 * them synchronously. Refs of 429 lockout answers are shown as evidence but not used for verification.
 */
export function collectRefs(...results: (HttpResult | null | undefined)[]): string[] {
  const refs: string[] = [];
  for (const r of results) if (r?.ref && (r.status === 403 || r.status === 413) && !refs.includes(r.ref)) refs.push(r.ref);
  return refs;
}

export function makeResult(
  def: AttackDef,
  started: number,
  ev: Evaluation,
  evidence: Evidence,
  overrides: { payload?: string; expected?: string; actual?: string; notes?: string[] } = {}
): AttackResult {
  return {
    id: def.id,
    name: def.name,
    suite: def.suite,
    owasp: def.owasp,
    severity: def.severity,
    mode: 'api',
    verdict: ev.verdict,
    layer: ev.layer ?? def.layer,
    payload: overrides.payload ?? def.payload,
    expected: overrides.expected ?? def.expected,
    actual: overrides.actual ?? ev.actual,
    notes: overrides.notes ?? ev.notes,
    evidence: { ...evidence, layer: evidence.layer ?? ev.layer },
    durationMs: Math.max(0, Date.now() - started),
  };
}

export function skipped(def: AttackDef, reason: string): AttackResult {
  return {
    id: def.id,
    name: def.name,
    suite: def.suite,
    owasp: def.owasp,
    severity: def.severity,
    mode: 'api',
    verdict: 'SKIPPED',
    layer: def.layer,
    payload: def.payload,
    expected: def.expected,
    actual: 'skipped',
    notes: [reason],
    evidence: {},
    durationMs: 0,
  };
}

export function verdictOnly(def: AttackDef, started: number, verdict: Verdict, actual: string, notes: string[], evidence: Evidence = {}): AttackResult {
  return makeResult(def, started, { verdict, actual, notes }, evidence);
}

/** A fresh jar with no session and no trusted-device cookie: what a real attacker has. */
export function attackerJar(): CookieJar {
  return new CookieJar();
}

export async function meStatus(ctx: RunContext, jar: CookieJar): Promise<number | null> {
  try {
    const res = await ctx.http.get(CONTRACT.paths.me, { jar });
    return res.status;
  } catch {
    return null;
  }
}

/** After a 429 with a short Retry-After: wait it out (the shield doing its job) and report whether we waited. */
export async function waitRetryAfter(ctx: RunContext, res: HttpResult): Promise<boolean> {
  if (res.status !== 429 || res.retryAfterSec === null || res.retryAfterSec > MAX_RETRY_WAIT_SEC) return false;
  ctx.log(`  429 from the shield; waiting ${res.retryAfterSec}s before the single retry...`);
  await ctx.sleep((res.retryAfterSec + 1) * 1000);
  return true;
}

export interface Variant {
  label: string;
  /** JSON body (serialised with JSON.stringify). */
  json?: unknown;
  /** Raw body (malformed/duplicate keys such as __proto__). */
  raw?: string;
  headers?: Record<string, string>;
  path?: string;
  method?: string;
  /** Accept 200 as "treated as inert data" (read-only search endpoints). */
  inertOn200?: boolean;
  /** Extra identity of the jar for the request (default: a fresh attacker jar per variant). */
  jar?: CookieJar;
}

export interface VariantOptions {
  evaluate?: Omit<EvaluateOptions, 'meStatus' | 'controlOk'>;
  /** Check `/api/auth/me` with the attack jar afterwards (default true). */
  checkMe?: boolean;
  /** Use the positive control (default true). */
  useControl?: boolean;
  /** Attack payloads in an email field: the guard allows only inert shapes (default true). */
  attack?: boolean;
  /** Wait out one 429 and retry (default true). */
  retry429?: boolean;
  accept?: string;
}

/**
 * Sends each variant with an ATTACKER jar (no session, no device cookie), evaluates the response and combines the
 * evaluations (worst wins). The shared workhorse of the injection / XSS / prototype-pollution attacks.
 */
export async function runVariants(ctx: RunContext, def: AttackDef, variants: readonly Variant[], opts: VariantOptions = {}): Promise<AttackResult> {
  const started = Date.now();
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const refs: string[] = [];
  let last: HttpResult | null = null;
  let lastJar = attackerJar();
  let maxLatency = 0;

  for (const v of variants) {
    const jar = v.jar ?? attackerJar();
    lastJar = jar;
    const send = (): Promise<HttpResult> => {
      const spec: RequestSpec = {
        method: v.method ?? 'POST',
        path: v.path ?? CONTRACT.paths.login,
        headers: v.headers,
        jar,
        attack: opts.attack ?? true,
        accept: opts.accept,
      };
      if (v.raw !== undefined) {
        spec.body = v.raw;
        spec.contentType = 'application/json';
      } else if (v.json !== undefined) {
        spec.json = v.json;
      }
      return ctx.http.request(spec);
    };
    let res = await send();
    if (opts.retry429 !== false && (await waitRetryAfter(ctx, res))) res = await send();
    last = res;
    maxLatency = Math.max(maxLatency, res.latencyMs);
    lines.push(`${v.label}: ${requestLine(res)}`);
    for (const r of collectRefs(res)) if (!refs.includes(r)) refs.push(r);
    const ev = evaluateBlocked(def, res, {
      ...(opts.evaluate ?? {}),
      inertOn200: v.inertOn200 ?? opts.evaluate?.inertOn200,
      baselineMs: opts.evaluate?.baselineMs ?? ctx.controls.blockedBaselineMs,
      controlOk: opts.useControl === false ? null : ctx.controls.loginWorks,
    });
    evals.push(ev);
  }

  let me: number | null = null;
  if (opts.checkMe !== false && last) {
    me = await meStatus(ctx, lastJar);
    if (me === 200) evals.push({ verdict: 'VULNERABLE', actual: '/api/auth/me answered 200', notes: ['The attack jar is authenticated.'] });
  }

  const combined = combineEvaluations(evals);
  return makeResult(def, started, combined, evidenceFrom(last, { refs, meStatus: me, latencyMs: maxLatency, requests: lines, ref: refs[0] }), {
    actual: variants.length > 1 ? `${variants.length} variants: ${combined.actual}` : combined.actual,
  });
}

/** Random synthetic unknown email, e.g. for a one-off probe. Matches the guard pattern. */
export function probeEmail(label: string): string {
  return `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomId(8)}@savora.test`;
}

export function def(id: string): AttackDef {
  return getDef(id);
}

export interface RegisterVariant {
  label: string;
  /** Overrides of name / password; email is always a fresh synthetic address. */
  name?: string;
  password?: string;
  /** Extra body keys (mass assignment, honeypot ...). */
  extra?: Record<string, unknown>;
  /** Raw JSON text instead of an object (needed for `__proto__` own keys). `{{base}}` is replaced by the three base fields. */
  rawTemplate?: string;
}

/**
 * Registers with hostile fields. A 4xx without a session is the defence; a created account is adopted for clean-up
 * and counts as VULNERABLE (the payload was accepted and stored).
 */
export async function runRegisterVariants(
  ctx: RunContext,
  def: AttackDef,
  variants: readonly RegisterVariant[],
  opts: { evaluate?: Omit<EvaluateOptions, 'meStatus' | 'controlOk'>; onCreated?: 'vulnerable' | 'check-role' } = {}
): Promise<AttackResult> {
  const started = Date.now();
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const refs: string[] = [];
  let last: HttpResult | null = null;

  for (const v of variants) {
    const email = probeEmail(def.id.replace(/^AT-/, '').replace(/-/g, ''));
    const name = v.name ?? syntheticName('probe');
    const password = v.password ?? generatePassword([email.split('@')[0] ?? '']);
    const jar = attackerJar();
    const send = (): Promise<HttpResult> => {
      if (v.rawTemplate !== undefined) {
        const base = `"name":${JSON.stringify(name)},"email":${JSON.stringify(email)},"password":${JSON.stringify(password)}`;
        return ctx.http.request({ method: 'POST', path: CONTRACT.paths.register, body: v.rawTemplate.replace('{{base}}', base), contentType: 'application/json', jar, attack: true });
      }
      return ctx.http.request({ method: 'POST', path: CONTRACT.paths.register, json: { name, email, password, ...(v.extra ?? {}) }, jar, attack: true });
    };
    let res = await send();
    if (await waitRetryAfter(ctx, res)) res = await send();
    last = res;
    lines.push(`${v.label}: ${requestLine(res)}`);
    for (const r of collectRefs(res)) if (!refs.includes(r)) refs.push(r);
    // A created account is an accepted attack.
    const adopted = ctx.accounts.adopt('extra', res, { name, email, password }, jar);
    if (adopted) {
      if (opts.onCreated === 'check-role' && adopted.userRole !== 'admin') {
        // Mass assignment: unknown fields were silently dropped and the account got the normal role: no privilege was granted.
        evals.push({ verdict: 'MITIGATED', actual: `HTTP ${res.status}, account created with role "${adopted.userRole}"`, notes: [`"${v.label}" was ignored (stripped) instead of rejected: no privilege was granted, but the request was accepted. The account is deleted in clean-up.`], layer: 'Allow-listed fields (strip)' });
      } else {
        evals.push({ verdict: 'VULNERABLE', actual: describeCreated(res), notes: [`"${v.label}" was accepted: an account was created (it will be deleted in clean-up).`], layer: 'None (request accepted)' });
      }
      continue;
    }
    evals.push(evaluateBlocked(def, res, { ...(opts.evaluate ?? {}), controlOk: null }));
  }

  const combined = combineEvaluations(evals);
  return makeResult(def, started, combined, evidenceFrom(last, { refs, requests: lines, ref: refs[0] }), {
    actual: variants.length > 1 ? `${variants.length} variants: ${combined.actual}` : combined.actual,
  });
}

function describeCreated(res: HttpResult): string {
  return `HTTP ${res.status}, account created`;
}

/** Combines the results of several sub-checks of one attack (worst verdict wins, evidence of the worst is kept). */
export function mergeResults(def: AttackDef, parts: readonly AttackResult[]): AttackResult {
  const verdict = combineEvaluations(parts.map((p) => ({ verdict: p.verdict, actual: p.actual, notes: p.notes }))).verdict;
  const worst = parts.find((p) => p.verdict === verdict) ?? parts[0];
  const notes: string[] = [];
  for (const p of parts) for (const n of p.notes) if (!notes.includes(n)) notes.push(n);
  const requests = parts.flatMap((p) => p.evidence.requests ?? []);
  const refs = [...new Set(parts.flatMap((p) => p.evidence.refs ?? []))];
  return {
    ...worst,
    verdict,
    actual: parts.map((p) => p.actual).join(' | '),
    notes,
    durationMs: parts.reduce((a, p) => a + p.durationMs, 0),
    evidence: { ...worst.evidence, requests, refs, ref: refs[0] ?? worst.evidence.ref },
    id: def.id,
  };
}

/** Optional detection check: did the Security Center record an event of `type` since the run began? Null = cannot tell. */
export async function eventSeen(ctx: RunContext, type: string): Promise<boolean | null> {
  if (!ctx.admin?.available) return null;
  await ctx.sleep(ctx.timings.feedSettleMs);
  const n = await ctx.admin.countEvents(type, ctx.startedAt.toISOString());
  return n === null ? null : n > 0;
}
