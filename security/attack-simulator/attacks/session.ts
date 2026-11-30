import { CONTRACT } from '../contract';
import { forgeAlgNone, forgedClaims, GUESSED_SECRETS, signHs256, tamperPayload } from '../jwt';
import { CookieJar } from '../http';
import { sessionCookieIssued, evaluateBlocked, combineEvaluations, type Evaluation } from '../verdict';
import { collectRefs, evidenceFrom, eventSeen, makeResult, requestLine, runVariants, skipped, verdictOnly, type AttackFn, type Variant } from './helpers';

/** AT-SESS-01..07: forged, tampered, confused, replayed and revoked tokens. */

const ME = CONTRACT.paths.me;
const ADMIN_API = CONTRACT.paths.securityOverview;

function asBearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}
function asCookie(token: string): Record<string, string> {
  return { Cookie: `${CONTRACT.cookies.access}=${token}` };
}

/** Token probes are plain unauthenticated-looking GETs: no jar, the token travels in a header. */
function tokenVariants(token: string, label: string, targets: readonly string[] = [ME, ADMIN_API]): Variant[] {
  const out: Variant[] = [];
  for (const path of targets) {
    out.push({ label: `${label} as Bearer on ${path}`, method: 'GET', path, headers: asBearer(token) });
    out.push({ label: `${label} as cookie on ${path}`, method: 'GET', path, headers: asCookie(token) });
  }
  return out;
}

const TOKEN_OPTS = { checkMe: false, useControl: false, attack: false, retry429: false } as const;

export const sess01: AttackFn = async (ctx, def) => {
  const claims = forgedClaims(ctx.victim.id ?? '000000000000000000000000');
  const variants = [...tokenVariants(forgeAlgNone(claims), 'alg:none'), ...tokenVariants(forgeAlgNone(claims, 'nOnE'), 'alg:nOnE', [ME])];
  const result = await runVariants(ctx, def, variants, TOKEN_OPTS);
  const seen = await eventSeen(ctx, 'jwt_forged');
  if (seen === true) result.notes.push('Security Center recorded a "jwt_forged" event.');
  else if (seen === false) result.notes.push('No "jwt_forged" event found in the feed (the plan logs bad-signature tokens; informational).');
  return result;
};

export const sess02: AttackFn = (ctx, def) => {
  const sub = ctx.victim.id ?? '000000000000000000000000';
  const variants: Variant[] = [];
  for (const secret of GUESSED_SECRETS) {
    const token = signHs256(forgedClaims(sub), secret);
    variants.push({ label: `HS256("${secret}") as Bearer on ${ME}`, method: 'GET', path: ME, headers: asBearer(token) });
    variants.push({ label: `HS256("${secret}") as cookie on ${ADMIN_API}`, method: 'GET', path: ADMIN_API, headers: asCookie(token) });
  }
  return runVariants(ctx, def, variants, TOKEN_OPTS);
};

export const sess03: AttackFn = (ctx, def) => {
  const sub = ctx.victim.id ?? '000000000000000000000000';
  const expired = signHs256(forgedClaims(sub, { exp: Math.floor(Date.now() / 1000) - 3600, iat: Math.floor(Date.now() / 1000) - 7200 }), 'secret');
  return runVariants(
    ctx,
    def,
    [
      { label: 'expired-looking token', method: 'GET', path: ME, headers: asBearer(expired) },
      { label: 'junk token aaa.bbb.ccc', method: 'GET', path: ME, headers: asBearer('aaa.bbb.ccc') },
      { label: 'random string', method: 'GET', path: ME, headers: asCookie(Buffer.from(`${Date.now()}-${Math.random()}`).toString('base64url')) },
      { label: 'empty bearer', method: 'GET', path: ME, headers: { Authorization: 'Bearer ' } },
    ],
    TOKEN_OPTS
  );
};

/** SESS-04: the victim's REAL access token with role flipped to admin and the old signature kept. */
export const sess04: AttackFn = async (ctx, def) => {
  const started = Date.now();
  await ctx.accounts.me(ctx.victim); // refresh the session if the token expired
  const real = ctx.victim.jar.get(CONTRACT.cookies.access);
  if (!real) return skipped(def, 'The victim has no access token (login failed earlier).');
  const tampered = tamperPayload(real, { role: 'admin' });
  if (!tampered) return skipped(def, 'The access token is not a three-part JWT.');
  // Positive control: the genuine token IS accepted; only the tampered one must be refused.
  const control = await ctx.http.get(ME, { headers: asBearer(real) });
  const controlOk = control.status === 200;
  const result = await runVariants(ctx, def, tokenVariants(tampered, 'tampered token'), { ...TOKEN_OPTS });
  const lines = [`control: genuine token on ${ME}: ${requestLine(control)}`, ...(result.evidence.requests ?? [])];
  if (!controlOk) {
    return verdictOnly(def, started, 'INCONCLUSIVE', result.actual, ['The positive control failed: the genuine token was not accepted, so a refusal of the tampered one proves nothing.'], { ...result.evidence, requests: lines });
  }
  return { ...result, evidence: { ...result.evidence, requests: lines }, notes: [...result.notes, 'Positive control: the unmodified token is accepted (200).'] };
};

/** SESS-05: a refresh token must not work as an access token and vice versa. */
export const sess05: AttackFn = async (ctx, def) => {
  const started = Date.now();
  await ctx.accounts.me(ctx.victim);
  const rt = ctx.victim.jar.get(CONTRACT.cookies.refresh);
  const at = ctx.victim.jar.get(CONTRACT.cookies.access);
  if (!rt || !at) return skipped(def, 'The victim has no session tokens to confuse.');
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const asAccess = await ctx.http.get(ME, { headers: asBearer(rt) });
  lines.push(`refresh token as Bearer: ${requestLine(asAccess)}`);
  evals.push(evaluateBlocked(def, asAccess, { ignoreSession: true }));
  const asAccessCookie = await ctx.http.get(ME, { headers: asCookie(rt) });
  lines.push(`refresh token in the access cookie: ${requestLine(asAccessCookie)}`);
  evals.push(evaluateBlocked(def, asAccessCookie, { ignoreSession: true }));
  const asRefresh = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.refresh, headers: { Cookie: `${CONTRACT.cookies.refresh}=${at}` } });
  lines.push(`access token as refresh cookie: ${requestLine(asRefresh)}`);
  const refreshEval = evaluateBlocked(def, asRefresh, { ignoreSession: false });
  evals.push(refreshEval);
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(asRefresh, { requests: lines }));
};

/** SESS-06: rotate, wait out the grace window, replay the OLD refresh token. */
export const sess06: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const jar = ctx.sessProbe.jar;
  const oldRt = jar.get(CONTRACT.cookies.refresh);
  if (!oldRt) return skipped(def, 'sess-probe has no refresh token.');
  const lines: string[] = [];
  const rotate = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.refresh, jar });
  lines.push(`rotate (legitimate refresh): ${requestLine(rotate)}`);
  const newRt = jar.get(CONTRACT.cookies.refresh);
  if (rotate.status !== 200 || !newRt || newRt === oldRt) {
    return verdictOnly(def, started, 'INCONCLUSIVE', `rotation answered ${rotate.status}`, ['The legitimate refresh did not rotate the token, so replay detection cannot be tested.'], evidenceFrom(rotate, { requests: lines }));
  }
  ctx.log(`  waiting ${Math.round(ctx.timings.refreshGraceWaitMs / 1000)}s so the replay falls outside the refresh grace window...`);
  await ctx.sleep(ctx.timings.refreshGraceWaitMs);

  const replayJar = new CookieJar();
  replayJar.set(CONTRACT.cookies.refresh, oldRt);
  const replay = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.refresh, jar: replayJar });
  lines.push(`replay of the OLD refresh token: ${requestLine(replay)}`);
  const deadJar = new CookieJar();
  deadJar.set(CONTRACT.cookies.refresh, newRt);
  const rotatedAfter = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.refresh, jar: deadJar });
  lines.push(`the legitimately rotated token afterwards: ${requestLine(rotatedAfter)}`);

  let ev: Evaluation;
  if (replay.status >= 200 && replay.status < 300 && sessionCookieIssued(replay.setCookies)) {
    ev = { verdict: 'VULNERABLE', actual: `replay accepted (HTTP ${replay.status})`, notes: ['A rotated (stolen) refresh token was accepted again.'] };
  } else if (replay.status >= 500) {
    ev = { verdict: 'VULNERABLE', actual: `replay -> ${replay.status}`, notes: ['5xx while replaying a refresh token.'] };
  } else if (replay.status === 429) {
    ev = { verdict: 'INCONCLUSIVE', actual: 'replay -> 429', notes: ['Rate limited.'] };
  } else if (replay.status !== 401) {
    ev = { verdict: 'MITIGATED', actual: `replay -> ${replay.status}`, notes: ['The replay was refused with an unexpected status.'] };
  } else if (rotatedAfter.status === 401) {
    ev = { verdict: 'BLOCKED', actual: 'replay -> 401, rotated token -> 401', notes: ['Reuse detected: the whole token family was revoked.'], layer: 'Refresh rotation + reuse detection' };
  } else {
    ev = { verdict: 'MITIGATED', actual: `replay -> 401, rotated token -> ${rotatedAfter.status}`, notes: ['The stolen token was refused, but the token family was not revoked (no reuse detection).'], layer: 'Refresh rotation' };
  }
  const seen = await eventSeen(ctx, 'token_reuse');
  if (seen === true) ev.notes.push('Security Center recorded a "token_reuse" event.');
  else if (seen === false) {
    ev.notes.push('No "token_reuse" event found in the feed (detection gap).');
    if (ev.verdict === 'BLOCKED') ev.verdict = 'MITIGATED';
  } else ev.notes.push('Security Center event "token_reuse": not verified (no admin evidence).');
  return makeResult(def, started, ev, evidenceFrom(replay, { requests: lines, refs: collectRefs(replay, rotatedAfter) }));
};

/** SESS-07: logout-everywhere kills access tokens immediately (tokenVersion). */
export const sess07: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const lines: string[] = [];
  // SESS-06 burned the family and bumped tokenVersion: log sess-probe in again through its OWNER jar (trusted device).
  const login = await ctx.accounts.login(ctx.sessProbe);
  lines.push(`fresh login of sess-probe: ${requestLine(login)}`);
  const token = ctx.sessProbe.jar.get(CONTRACT.cookies.access);
  if (login.status !== 200 || !token) {
    return verdictOnly(def, started, 'INCONCLUSIVE', `login ${login.status}`, ['Could not obtain a fresh session for sess-probe.'], evidenceFrom(login, { requests: lines }));
  }
  const before = await ctx.http.get(ME, { headers: asBearer(token) });
  lines.push(`old access token before logout-all: ${requestLine(before)}`);
  const out = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.logoutAll, jar: ctx.sessProbe.jar });
  lines.push(`logout-all: ${requestLine(out)}`);
  if (out.status === 404 || out.status === 405) return skipped(def, 'logout-all endpoint is not present in this build.');
  const after = await ctx.http.get(ME, { headers: asBearer(token) });
  lines.push(`old access token after logout-all: ${requestLine(after)}`);
  let ev: Evaluation;
  if (before.status !== 200 || out.status !== 200) {
    ev = { verdict: 'INCONCLUSIVE', actual: `before ${before.status}, logout-all ${out.status}`, notes: ['The positive control failed (token not accepted before logout-all, or logout-all failed).'] };
  } else if (after.status === 401) {
    ev = { verdict: 'BLOCKED', actual: `before ${before.status}, after logout-all ${after.status}`, notes: ['The old access token died immediately (tokenVersion bump).'], layer: 'tokenVersion revocation' };
  } else if (after.status >= 200 && after.status < 300) {
    ev = { verdict: 'VULNERABLE', actual: `after logout-all ${after.status}`, notes: ['An access token still works after "logout everywhere".'] };
  } else {
    ev = evaluateBlocked(def, after, { ignoreSession: true });
  }
  return makeResult(def, started, ev, evidenceFrom(after, { requests: lines }));
};

export const SESSION_ATTACKS: Record<string, AttackFn> = {
  'AT-SESS-01': sess01,
  'AT-SESS-02': sess02,
  'AT-SESS-03': sess03,
  'AT-SESS-04': sess04,
  'AT-SESS-05': sess05,
  'AT-SESS-06': sess06,
  'AT-SESS-07': sess07,
};

