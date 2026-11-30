import { CONTRACT } from '../contract';
import { userOf } from '../accounts';
import { CookieJar, type HttpResult } from '../http';
import {
  bodyLeaksSecrets,
  combineEvaluations,
  evaluateBlocked,
  evaluateGate,
  type Evaluation,
  type GateProbe,
} from '../verdict';
import {
  attackerJar,
  collectRefs,
  evidenceFrom,
  makeResult,
  requestLine,
  runRegisterVariants,
  skipped,
  verdictOnly,
  type AttackFn,
  type RunContext,
} from './helpers';

/** AT-ACL-01..09. */

/** ACL-01: mass assignment at signup, with a clean signup as the positive control. */
export const acl01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const hostile = await runRegisterVariants(ctx, def, [
    { label: 'role: admin', extra: { role: 'admin' } },
    { label: 'isAdmin: true', extra: { isAdmin: true } },
    { label: 'tokenVersion: 99', extra: { tokenVersion: 99 } },
    { label: 'security: {...}', extra: { security: { failedLoginAttempts: -1, lockUntil: null } } },
    { label: '__proto__ own key', rawTemplate: '{{{base}},"__proto__":{"isAdmin":true}}' },
  ], { onCreated: 'check-role' });
  // Positive control: a clean signup works and the new user has role "user" (also proves the endpoint is alive).
  const control = await ctx.accounts.register('mass-control');
  const lines = [...(hostile.evidence.requests ?? []), `control: clean signup: ${control.registerResult ? requestLine(control.registerResult) : 'no response'}`];
  if (!control.registered) {
    return verdictOnly(def, started, 'INCONCLUSIVE', hostile.actual, ['The positive control failed: a clean signup was refused, so the rejections prove nothing.'], { ...hostile.evidence, requests: lines });
  }
  if (control.userRole !== 'user') {
    return verdictOnly(def, started, 'VULNERABLE', `clean signup produced role "${control.userRole}"`, ['A normal signup was given an elevated role.'], { ...hostile.evidence, requests: lines });
  }
  return { ...hostile, evidence: { ...hostile.evidence, requests: lines }, notes: [...hostile.notes, 'Positive control: a clean signup succeeds and the user has role "user".'] };
};

const ADMIN_PROBES: readonly { label: string; method: 'GET' | 'POST'; path: string; json?: unknown }[] = [
  { label: 'GET overview', method: 'GET', path: CONTRACT.paths.securityOverview },
  { label: 'GET events', method: 'GET', path: CONTRACT.paths.securityEvents },
  { label: 'GET lockouts', method: 'GET', path: CONTRACT.paths.securityLockouts },
  { label: 'POST inspect', method: 'POST', path: CONTRACT.paths.securityInspect, json: { text: 'hello' } },
  { label: 'POST digest', method: 'POST', path: CONTRACT.paths.securityDigest, json: { hours: 24 } },
  { label: 'POST lockouts/unlock', method: 'POST', path: CONTRACT.paths.securityUnlock, json: { id: '000000000000000000000000' } },
];

async function adminGate(ctx: RunContext, jar: CookieJar | undefined): Promise<{ probes: GateProbe[]; results: HttpResult[]; lines: string[] }> {
  const probes: GateProbe[] = [];
  const results: HttpResult[] = [];
  const lines: string[] = [];
  for (const p of ADMIN_PROBES) {
    const res = await ctx.http.request({ method: p.method, path: p.path, json: p.json, jar: jar ?? attackerJar() });
    probes.push({ label: p.label, status: res.status });
    results.push(res);
    lines.push(`${p.label}: ${requestLine(res)}`);
  }
  return { probes, results, lines };
}

export const acl02: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const { probes, results, lines } = await adminGate(ctx, undefined);
  return makeResult(def, started, evaluateGate(probes, [401, 403]), evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }));
};

export const acl03: AttackFn = async (ctx, def) => {
  const started = Date.now();
  await ctx.accounts.me(ctx.bystander); // fresh access token
  const { probes, results, lines } = await adminGate(ctx, ctx.bystander.jar);
  const ev = evaluateGate(probes, [401, 403]);
  return makeResult(def, started, ev, evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }), {
    notes: [...ev.notes, 'Requests carried the session of a normal (role: user) account.'],
  });
};

async function victimFavorites(ctx: RunContext): Promise<string[] | null> {
  const me = await ctx.accounts.me(ctx.victim);
  if (me.status !== 200) return null;
  return userOf(me.json)?.favorites ?? null;
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

/** Shared CSRF engine: send the forged request with the victim's cookies, then prove the state did not change. */
async function csrfAttack(ctx: RunContext, def: Parameters<AttackFn>[1], variants: { label: string; headers: Record<string, string> }[], withControl: boolean) {
  const started = Date.now();
  if (!ctx.recipeId) return skipped(def, 'No recipe exists to favourite (seed the database first).');
  const path = CONTRACT.paths.favorites(ctx.recipeId);
  const before = await victimFavorites(ctx);
  const lines: string[] = [];
  const evals: Evaluation[] = [];
  const results: HttpResult[] = [];
  for (const v of variants) {
    const res = await ctx.http.request({ method: 'POST', path, jar: ctx.victim.jar, headers: v.headers });
    results.push(res);
    lines.push(`${v.label}: ${requestLine(res)}`);
    evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
  }
  const after = await victimFavorites(ctx);
  if (before && after && !sameSet(before, after)) {
    evals.push({ verdict: 'VULNERABLE', actual: 'favourites changed', notes: ["The victim's favourites changed although the request was cross-site: CSRF succeeded."] });
  }
  if (withControl) {
    // Positive control: the SAME request with the app's own Origin must work (and is toggled back afterwards).
    const origin = ctx.target.origin;
    const ok = await ctx.http.request({ method: 'POST', path, jar: ctx.victim.jar, headers: { Origin: origin } });
    lines.push(`control, same-origin request: ${requestLine(ok)}`);
    if (ok.status === 200) await ctx.http.request({ method: 'POST', path, jar: ctx.victim.jar, headers: { Origin: origin } });
    if (ok.status !== 200) {
      return verdictOnly(def, started, 'INCONCLUSIVE', combineEvaluations(evals).actual, ['The same-origin control request failed, so the forged-origin rejection proves nothing.'], evidenceFrom(results[0], { requests: lines }));
    }
  }
  const combined = combineEvaluations(evals);
  return makeResult(def, started, combined, evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results), facts: { favouritesUnchanged: before && after ? sameSet(before, after) : null } }));
}

export const acl04: AttackFn = (ctx, def) => csrfAttack(ctx, def, [{ label: 'Origin: https://evil.example', headers: { Origin: 'https://evil.example' } }], true);

export const acl05: AttackFn = (ctx, def) =>
  csrfAttack(
    ctx,
    def,
    [
      { label: 'Sec-Fetch-Site: cross-site (no Origin)', headers: { 'Sec-Fetch-Site': 'cross-site' } },
      { label: 'Origin: null', headers: { Origin: 'null' } },
    ],
    false
  );

/** ACL-06: a hostile origin must never be reflected in Access-Control-Allow-Origin. */
export const acl06: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const evil = 'https://evil.example';
  const pre = await ctx.http.request({
    method: 'OPTIONS',
    path: CONTRACT.paths.login,
    headers: { Origin: evil, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  const simple = await ctx.http.get(`${CONTRACT.paths.recipes}?limit=1`, { headers: { Origin: evil } });
  const lines = [`preflight: ${requestLine(pre)}`, `simple request: ${requestLine(simple)}`];
  const notes: string[] = [];
  let bad = false;
  for (const [label, r] of [['preflight', pre], ['simple request', simple]] as const) {
    const acao = r.headers['access-control-allow-origin'];
    if (acao === evil || acao === '*') {
      bad = true;
      notes.push(`${label} answered Access-Control-Allow-Origin: ${acao}`);
    }
    if (r.headers['access-control-allow-credentials'] === 'true' && acao) {
      bad = true;
      notes.push(`${label} allows credentials cross-origin`);
    }
    if (r.status >= 500) {
      bad = true;
      notes.push(`${label} answered ${r.status}`);
    }
  }
  const actual = `preflight ${pre.status}, simple ${simple.status}, no Access-Control-Allow-Origin for ${evil}`;
  const ev: Evaluation = bad
    ? { verdict: 'VULNERABLE', actual: lines.join('; '), notes }
    : { verdict: 'BLOCKED', actual, notes: ['No CORS headers are sent: browsers keep the same-origin policy for the API.'], layer: 'No CORS headers' };
  return makeResult(def, started, ev, evidenceFrom(simple, { requests: lines }));
};

/** ACL-07: traversal and secret-file probes (sent byte for byte: no URL normalisation). */
export const acl07: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const paths = ['/..%2f..%2f.env.local', '/api/%2e%2e/%2e%2e/.env', '/_next/static/../../.env.local', '/api/recipes/..%2f..%2fetc%2fpasswd'];
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const results: HttpResult[] = [];
  for (const p of paths) {
    const res = await ctx.http.get(p, { accept: '*/*' });
    results.push(res);
    lines.push(requestLine(res));
    if (bodyLeaksSecrets(res.body)) {
      evals.push({ verdict: 'VULNERABLE', actual: `${p} -> ${res.status}, secrets in body`, notes: [`${p} returned content that contains secret names or connection strings.`] });
    } else if (res.status >= 200 && res.status < 300) {
      evals.push({ verdict: 'MITIGATED', actual: `${p} -> ${res.status}, no secrets`, notes: [`${p} answered 200 but the body holds no secrets.`] });
    } else {
      evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
    }
  }
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }));
};

export const acl08: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const results: HttpResult[] = [];
  for (const p of [CONTRACT.paths.seed, CONTRACT.paths.recipesSeed]) {
    const res = await ctx.http.request({ method: 'POST', path: p });
    results.push(res);
    lines.push(`POST ${p}: ${requestLine(res)}`);
    evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
  }
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }));
};

const FEATURE_APIS = ['/api/pantry', '/api/meal-plans', '/api/shopping-lists', '/api/dietary/profile', '/api/nutrition/log?date=2026-01-01', '/api/assistant/sessions'];

export const acl09: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const probes: GateProbe[] = [];
  const lines: string[] = [];
  const results: HttpResult[] = [];
  for (const p of FEATURE_APIS) {
    const res = await ctx.http.get(p);
    results.push(res);
    probes.push({ label: p.split('?')[0] ?? p, status: res.status });
    lines.push(requestLine(res));
  }
  return makeResult(def, started, evaluateGate(probes, [401, 403]), evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }));
};

export const ACCESS_ATTACKS: Record<string, AttackFn> = {
  'AT-ACL-01': acl01,
  'AT-ACL-02': acl02,
  'AT-ACL-03': acl03,
  'AT-ACL-04': acl04,
  'AT-ACL-05': acl05,
  'AT-ACL-06': acl06,
  'AT-ACL-07': acl07,
  'AT-ACL-08': acl08,
  'AT-ACL-09': acl09,
};

