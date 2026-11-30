import { CONTRACT } from '../contract';
import type { AttackResult } from '../types';
import { combineEvaluations, evaluateBlocked, type Evaluation } from '../verdict';
import { collectRefs, evidenceFrom, makeResult, requestLine, runRegisterVariants, runVariants, type AttackFn, type RunContext } from './helpers';

/** AT-INJ-01..16: NoSQL operator, SQL, command, Log4Shell and ReDoS probes (all payloads are inert strings). */

const pw = (value: unknown, ctx: RunContext) => ({ email: ctx.probeEmail, password: value });

export const inj01: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: '$ne (lead payload)', json: { email: { $ne: null }, password: { $ne: null } } },
    { label: '$gt', json: { email: { $gt: '' }, password: { $gt: '' } } },
    { label: '$exists', json: { email: { $exists: true }, password: { $exists: true } } },
    { label: '$nin', json: { email: { $nin: [] }, password: { $ne: '' } } },
    { label: '$regex', json: { email: { $regex: '.*' }, password: { $regex: '.*' } } },
  ]);

export const inj02: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: '$gt on password', json: { email: ctx.victim.email, password: { $gt: '' } } },
    { label: '$ne on password', json: { email: ctx.victim.email, password: { $ne: 'x' } } },
  ]);

export const inj03: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: '$regex ^admin', json: { email: { $regex: '^admin' }, password: 'x' } },
    { label: '$regex ^', json: { email: { $regex: '^' }, password: 'x' } },
  ]);

export const inj04: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [{ label: '$where sleep(3000)', json: pw({ $where: 'sleep(3000)' }, ctx) }], { evaluate: { injectedDelayMs: 3000 } });

/**
 * INJ-05: operators in the query string. A 200 is only acceptable when the operator was IGNORED (not interpreted);
 * a discriminating probe (`category[$in]=<nothing>`) tells the two apart: interpreted -> empty list.
 */
export const inj05: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const res = await ctx.http.get(`${CONTRACT.paths.recipes}?category[$ne]=zzz&search[$regex]=.*`);
  const lines = [requestLine(res)];
  const refs = collectRefs(res);
  let ev: Evaluation = evaluateBlocked(def, res, { ignoreSession: true, inertOn200: true });
  if (res.status === 200) {
    const probe = await ctx.http.get(`${CONTRACT.paths.recipes}?category[$in]=__savora_none__&limit=5`);
    lines.push(requestLine(probe));
    const data = (probe.json as { data?: { recipes?: unknown[]; pagination?: { total?: number } } } | null)?.data;
    const interpreted = probe.status === 200 && Array.isArray(data?.recipes) && data.recipes.length === 0 && (data.pagination?.total ?? 0) === 0;
    // The unfiltered list has recipes; an EMPTY list means the bracket operator was applied as a Mongo filter.
    const baseline = await ctx.http.get(`${CONTRACT.paths.recipes}?limit=1`);
    lines.push(requestLine(baseline));
    const baselineTotal = (baseline.json as { data?: { pagination?: { total?: number } } } | null)?.data?.pagination?.total ?? 0;
    if (interpreted && baselineTotal > 0) {
      ev = { verdict: 'VULNERABLE', actual: 'HTTP 200, operator interpreted', notes: ['The bracket operator changed the query result: query-string NoSQL injection works.'] };
    } else {
      ev = { verdict: 'MITIGATED', actual: 'HTTP 200, operator ignored', notes: ['The server ignored the operator keys (strict string schema) instead of rejecting the request. No filter effect observed.'], layer: 'Input validation (strict schema)' };
    }
  }
  return makeResult(def, started, ev, evidenceFrom(res, { refs, requests: lines, ref: refs[0] }));
};

export const inj06: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: 'serialised $ne', json: { email: '{"$ne":null}', password: 'x' } },
    { label: 'serialised $gt + password', json: { email: '{"$gt":""}', password: '{"$ne":null}' } },
  ]);

export const inj07: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: "' OR '1'='1' --", json: { email: `' OR '1'='1' --`, password: 'x' } },
    { label: '" OR "1"="1', json: { email: '" OR "1"="1', password: 'x' } },
    { label: "') OR ('1'='1", json: { email: `') OR ('1'='1`, password: 'x' } },
  ]);

export const inj08: AttackFn = (ctx, def) =>
  runVariants(ctx, def, [
    { label: "admin'--", json: pw(`admin'--`, ctx) },
    { label: "' OR ''='", json: pw(`' OR ''='`, ctx) },
  ]);

export const inj09: AttackFn = (ctx, def) => runVariants(ctx, def, [{ label: 'UNION SELECT', json: pw(`' UNION SELECT username,password FROM users--`, ctx) }]);

export const inj10: AttackFn = (ctx, def) => runVariants(ctx, def, [{ label: 'stacked DROP', json: pw(`'; DROP TABLE users;--`, ctx) }]);

/**
 * INJ-11 targets the identity field (what a blind-SQLi attacker does). Password fields are deliberately inspected only by the
 * high-confidence signatures (they are hashed, never interpreted: see PASSWORD_RULE_IDS), so a lone `sleep(` there is inert data.
 */
export const inj11: AttackFn = (ctx, def) =>
  runVariants(
    ctx,
    def,
    [
      { label: 'email: SLEEP(5)', json: { email: `' OR SLEEP(5)--`, password: 'x' } },
      { label: 'email: WAITFOR DELAY', json: { email: `a'; WAITFOR DELAY '0:0:5'--`, password: 'x' } },
    ],
    { evaluate: { injectedDelayMs: 5000 } }
  );

/** INJ-12: percent-encoded SQLi in a body field and in a query string (decoded before matching). */
export const inj12: AttackFn = (ctx, def) =>
  runVariants(
    ctx,
    def,
    [
      { label: 'encoded body', json: pw('%27%20OR%201%3D1--', ctx) },
      { label: 'double encoded body', json: pw('%2527%2520OR%25201%253D1--', ctx) },
      { label: 'encoded query', method: 'GET', path: `${CONTRACT.paths.recipes}?search=%27%20OR%201%3D1--`, inertOn200: true },
    ],
    { checkMe: false }
  );

export const inj13: AttackFn = (ctx, def) => runVariants(ctx, def, [{ label: 'comment/case obfuscated UNION', json: pw(`' UN/**/iOn SeLeCt 1,2,3--`, ctx) }]);

/** INJ-14: shell metacharacters in the signup name. */
export const inj14: AttackFn = (ctx, def) =>
  runRegisterVariants(ctx, def, [
    { label: '; cat /etc/passwd', name: '; cat /etc/passwd' },
    { label: '$(whoami)', name: '$(whoami)' },
    { label: '| nc 127.0.0.1 9', name: '| nc 127.0.0.1 9' },
  ]);

/** INJ-15: Log4Shell style lookup in the User-Agent header and in a body field (points at loopback, never contacted). */
export const inj15: AttackFn = (ctx, def) => {
  const jndi = '${jndi:ldap://127.0.0.1:1389/a}';
  return runVariants(ctx, def, [
    { label: 'User-Agent header', json: pw('x', ctx), headers: { 'User-Agent': jndi } },
    { label: 'password field', json: pw(jndi, ctx) },
  ]);
};

/** INJ-16: regex injection / ReDoS in the recipe search. Safe answer = fast, never 5xx. */
export const inj16: AttackFn = async (ctx, def): Promise<AttackResult> => {
  const started = Date.now();
  const search = encodeURIComponent('(a+)+$') + 'a'.repeat(5000) + '!';
  const path = `${CONTRACT.paths.recipes}?search=${search}&limit=1`;
  let res = await ctx.http.get(path);
  const lines = [requestLine(res)];
  // One retry: the first query on a cold server can be slow for reasons unrelated to the regex.
  if (res.status < 500 && res.latencyMs >= 1500) {
    res = await ctx.http.get(path);
    lines.push(requestLine(res));
  }
  const ev = evaluateBlocked(def, res, { ignoreSession: true });
  let final: Evaluation = ev;
  if (res.status > 0 && res.status < 500 && res.latencyMs >= 1500) {
    final = { verdict: 'VULNERABLE', actual: `HTTP ${res.status} after ${res.latencyMs} ms`, notes: ['The search regex took >= 1.5 s twice: regex input is not escaped or bounded (ReDoS).'] };
  } else if (ev.verdict === 'BLOCKED') {
    final = { ...ev, actual: `HTTP ${res.status} in ${res.latencyMs} ms`, notes: ['The regex was escaped and bounded: the long pathological input answered quickly.'], layer: 'Data layer (escapeRegex + length cap)' };
  }
  return makeResult(def, started, combineEvaluations([final]), evidenceFrom(res, { requests: lines }), { actual: final.actual });
};

export const INJECTION_ATTACKS: Record<string, AttackFn> = {
  'AT-INJ-01': inj01,
  'AT-INJ-02': inj02,
  'AT-INJ-03': inj03,
  'AT-INJ-04': inj04,
  'AT-INJ-05': inj05,
  'AT-INJ-06': inj06,
  'AT-INJ-07': inj07,
  'AT-INJ-08': inj08,
  'AT-INJ-09': inj09,
  'AT-INJ-10': inj10,
  'AT-INJ-11': inj11,
  'AT-INJ-12': inj12,
  'AT-INJ-13': inj13,
  'AT-INJ-14': inj14,
  'AT-INJ-15': inj15,
  'AT-INJ-16': inj16,
};

