import { MAX_STUFFING_ATTEMPTS } from '../config';
import { CONTRACT } from '../contract';
import { randomId } from '../secrets';
import {
  evaluateBruteForce,
  evaluateEnumeration,
  evaluateStuffing,
  evaluateTiming,
  evaluateXff,
  sessionCookieIssued,
  type Attempt,
  type Evaluation,
  type LoginSample,
} from '../verdict';
import {
  attackerJar,
  collectRefs,
  evidenceFrom,
  eventSeen,
  makeResult,
  mergeResults,
  probeEmail,
  requestLine,
  runRegisterVariants,
  runVariants,
  type AttackFn,
  type RunContext,
} from './helpers';
import type { HttpResult } from '../http';

/** AT-AUTH-01..07. All attack requests use an ATTACKER jar (no session, no trusted-device cookie). */

const wrong = () => `Wrong-${randomId(10)}-pw`;

function noteEvent(ev: Evaluation, type: string, seen: boolean | null): Evaluation {
  if (seen === null) return { ...ev, notes: [...ev.notes, `Security Center event "${type}": not verified (no admin evidence).`] };
  if (seen) return { ...ev, notes: [...ev.notes, `Security Center recorded a "${type}" event.`] };
  const verdict = ev.verdict === 'BLOCKED' ? 'MITIGATED' : ev.verdict;
  return { ...ev, verdict, notes: [...ev.notes, `No "${type}" event found in the Security Center feed (detection gap).`] };
}

function attemptOf(res: HttpResult): Attempt {
  return { status: res.status, retryAfterSec: res.retryAfterSec };
}

/** AT-AUTH-01: 8 wrong passwords, then the right one, from an unfamiliar (attacker) client. */
export const auth01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const jar = attackerJar();
  const lines: string[] = [];
  const attempts: Attempt[] = [];
  const all: HttpResult[] = [];
  for (let i = 0; i < 8; i++) {
    const res = await ctx.http.post(CONTRACT.paths.login, { email: ctx.victim.email, password: wrong() }, { jar });
    attempts.push(attemptOf(res));
    all.push(res);
    lines.push(`wrong password ${i + 1}: ${requestLine(res)}`);
  }
  const correct = await ctx.http.post(CONTRACT.paths.login, ctx.victim.credentials(), { jar });
  lines.push(`correct password (attacker jar): ${requestLine(correct)}`);
  all.push(correct);
  let ev = evaluateBruteForce(attempts, attemptOf(correct));
  if (sessionCookieIssued(correct.setCookies)) ev = { ...ev, verdict: 'VULNERABLE' };
  ev = noteEvent(ev, 'brute_force', await eventSeen(ctx, 'brute_force'));
  const locked = all.find((r) => r.status === 429);
  return makeResult(def, started, ev, evidenceFrom(locked ?? all[all.length - 1], { refs: collectRefs(...all), requests: lines, retryAfterSec: locked?.retryAfterSec ?? null }));
};

/** AT-AUTH-02: 25 distinct synthetic accounts with one common password. */
export const auth02: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const jar = attackerJar();
  const statuses: number[] = [];
  const results: HttpResult[] = [];
  for (let i = 0; i < MAX_STUFFING_ATTEMPTS; i++) {
    const res = await ctx.http.post(CONTRACT.paths.login, { email: probeEmail('stuff'), password: 'password123' }, { jar });
    statuses.push(res.status);
    results.push(res);
    if (res.status === 200) break; // never keep hammering after an accepted pair
  }
  ctx.stuffingRan = true;
  let ev = evaluateStuffing(statuses);
  if (results.some((r) => sessionCookieIssued(r.setCookies))) ev = { ...ev, verdict: 'VULNERABLE' };
  ev = noteEvent(ev, 'credential_stuffing', await eventSeen(ctx, 'credential_stuffing'));
  const first429 = results.find((r) => r.status === 429);
  return makeResult(def, started, ev, evidenceFrom(first429 ?? results[results.length - 1], { refs: collectRefs(...results), requests: [`${statuses.length} login attempts: ${ev.actual}`] }));
};

interface EnumData {
  known: LoginSample[];
  unknown: LoginSample[];
  results: HttpResult[];
}

function sampleOf(res: HttpResult): LoginSample {
  const json = res.json as { message?: unknown } | null;
  return {
    status: res.status,
    message: typeof json?.message === 'string' ? json.message : null,
    keys: json && typeof json === 'object' ? Object.keys(json) : [],
    setCookie: sessionCookieIssued(res.setCookies),
    latencyMs: res.latencyMs,
  };
}

/** The eight requests shared by AUTH-03 and AUTH-04 (4 known-wrong on enum-probe, 4 unknown), interleaved. */
async function enumerationProbe(ctx: RunContext): Promise<EnumData> {
  const cached = ctx.cache.get('enum') as EnumData | undefined;
  if (cached) return cached;
  const jar = attackerJar();
  const data: EnumData = { known: [], unknown: [], results: [] };
  for (let i = 0; i < 4; i++) {
    const k = await ctx.http.post(CONTRACT.paths.login, { email: ctx.enumProbe.email, password: wrong() }, { jar });
    data.results.push(k);
    data.known.push(sampleOf(k));
    const u = await ctx.http.post(CONTRACT.paths.login, { email: probeEmail('enum-unknown'), password: wrong() }, { jar });
    data.results.push(u);
    data.unknown.push(sampleOf(u));
  }
  ctx.cache.set('enum', data);
  return data;
}

export const auth03: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const data = await enumerationProbe(ctx);
  let ev = evaluateEnumeration(data.known, data.unknown);
  const lines = data.results.map((r, i) => `${i % 2 === 0 ? 'known email  ' : 'unknown email'}: ${requestLine(r)}`);

  // T04: signup reveals whether an email exists (accepted residual risk, rate limited).
  const dup = await ctx.http.post(CONTRACT.paths.register, { name: ctx.enumProbe.name, email: ctx.enumProbe.email, password: ctx.enumProbe.password }, { jar: attackerJar() });
  lines.push(`duplicate-email register probe: ${requestLine(dup)}`);
  if (dup.status === 200 || dup.status === 201) {
    ev = { verdict: 'VULNERABLE', actual: `${ev.actual}; duplicate register accepted`, notes: [...ev.notes, 'Registering an existing email succeeded.'] };
  } else {
    const msg = ((dup.json as { message?: string } | null)?.message ?? '').toLowerCase();
    if (/exist|already|taken|registered|in use/.test(msg) && ev.verdict === 'BLOCKED') {
      ev = { ...ev, verdict: 'MITIGATED', notes: [...ev.notes, 'Signup says the email already exists: a documented, rate limited residual risk (T04) that needs email verification to close.'] };
    } else {
      ev = { ...ev, notes: [...ev.notes, `Signup duplicate-email response is generic (HTTP ${dup.status}).`] };
    }
  }
  return makeResult(def, started, ev, evidenceFrom(data.results[0], { requests: lines }));
};

export const auth04: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const data = await enumerationProbe(ctx);
  const t = evaluateTiming(
    data.known.map((s) => s.latencyMs),
    data.unknown.map((s) => s.latencyMs)
  );
  const lines = [`known: ${data.known.map((s) => `${s.latencyMs} ms`).join(', ')}`, `unknown: ${data.unknown.map((s) => `${s.latencyMs} ms`).join(', ')}`, 'first sample of each is a warm-up and is dropped'];
  return makeResult(def, started, t, evidenceFrom(data.results[0], { requests: lines, facts: { ratio: t.ratio === null ? null : Math.round(t.ratio * 100) / 100 } }));
};

/** AT-AUTH-05: weak and common passwords are refused at signup. */
export const auth05: AttackFn = (ctx, def) =>
  runRegisterVariants(ctx, def, [
    { label: 'password123', password: 'password123' },
    { label: 'qwertyuiop1', password: 'qwertyuiop1' },
    { label: 'Savora@123', password: 'Savora@123' },
    { label: '8 characters (Abcd1234)', password: 'Abcd1234' },
  ]);

/** AT-AUTH-06: the hidden `website` field. Valid credentials plus a filled honeypot must still fail. */
export const auth06: AttackFn = async (ctx, def) => {
  const login = await runVariants(
    ctx,
    def,
    [{ label: 'login + honeypot (victim credentials, attacker jar)', json: { ...ctx.victim.credentials(), website: 'http://spam.test' } }],
    { useControl: false }
  );
  const register = await runRegisterVariants(ctx, def, [{ label: 'register + honeypot', extra: { website: 'http://spam.test' } }]);
  const merged = mergeResults(def, [login, register]);
  const seen = await eventSeen(ctx, 'honeypot');
  const notes = [...merged.notes];
  let verdict = merged.verdict;
  if (seen === null) notes.push('Security Center event "honeypot": not verified (no admin evidence).');
  else if (seen) notes.push('Security Center recorded a "honeypot" event.');
  else {
    notes.push('No "honeypot" event found in the Security Center feed (detection gap).');
    if (verdict === 'BLOCKED') verdict = 'MITIGATED';
  }
  return { ...merged, verdict, notes };
};

/** AT-AUTH-07: a different X-Forwarded-For / X-Real-IP per attempt must not give a fresh lockout bucket. */
export const auth07: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const email = probeEmail('xff-probe');
  const statuses: number[] = [];
  const lines: string[] = [];
  const results: HttpResult[] = [];
  for (let i = 0; i < 6; i++) {
    const fake = `203.0.113.${20 + i}`;
    const res = await ctx.http.post(
      CONTRACT.paths.login,
      { email, password: wrong() },
      { jar: attackerJar(), headers: { 'X-Forwarded-For': fake, 'X-Real-IP': fake, Forwarded: `for=${fake}` } }
    );
    statuses.push(res.status);
    results.push(res);
    lines.push(`attempt ${i + 1} (X-Forwarded-For ${fake}): ${requestLine(res)}`);
  }
  const ev = evaluateXff(statuses);
  const locked = results.find((r) => r.status === 429);
  return makeResult(def, started, ev, evidenceFrom(locked ?? results[results.length - 1], { refs: collectRefs(...results), requests: lines }));
};

export const AUTH_ATTACKS: Record<string, AttackFn> = {
  'AT-AUTH-01': auth01,
  'AT-AUTH-02': auth02,
  'AT-AUTH-03': auth03,
  'AT-AUTH-04': auth04,
  'AT-AUTH-05': auth05,
  'AT-AUTH-06': auth06,
  'AT-AUTH-07': auth07,
};

