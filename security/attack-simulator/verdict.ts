import { CONTRACT } from './contract';
import type { AttackDef, AttackResult, Verdict } from './types';

/**
 * Evidence based verdict evaluation (threat model section 8). Pure functions: no I/O, fully unit tested.
 *
 *  BLOCKED       expected defensive status AND no session cookie AND /me still 401 (where checked) AND the positive control worked
 *  MITIGATED     defended, but by a deeper layer than intended, or with a documented residual risk / dev-only relaxation
 *  VULNERABLE    the attack worked, the server answered 5xx, or an expected control was missing
 *  INCONCLUSIVE  a 429 masked the validation layer, a control failed, or there was no response
 *  SKIPPED       prerequisite missing
 */

export interface Probe {
  /** 0 means no HTTP response at all. */
  status: number;
  setCookies: string[];
  latencyMs: number;
  /** lower-cased header names */
  headers: Record<string, string>;
  body: string;
  /** Network error code when status is 0 (ECONNRESET, EPIPE, ETIMEDOUT...). */
  error?: string;
}

export interface Evaluation {
  verdict: Verdict;
  actual: string;
  notes: string[];
  /** The layer that answered, derived from the response shape. */
  layer?: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Response parsing helpers
// ---------------------------------------------------------------------------------------------------------------

function parseCookieLine(line: string): { name: string; value: string; attrs: Map<string, string> } | null {
  const parts = line.split(';');
  const first = parts[0] ?? '';
  const eq = first.indexOf('=');
  if (eq <= 0) return null;
  const attrs = new Map<string, string>();
  for (const part of parts.slice(1)) {
    const i = part.indexOf('=');
    const key = (i < 0 ? part : part.slice(0, i)).trim().toLowerCase();
    if (key) attrs.set(key, i < 0 ? '' : part.slice(i + 1).trim());
  }
  return { name: first.slice(0, eq).trim(), value: first.slice(eq + 1).trim(), attrs };
}

/** True when a Set-Cookie line actually clears the cookie (empty value, Max-Age<=0 or an Expires in the past). */
export function isClearingCookie(line: string, now: number = Date.now()): boolean {
  const c = parseCookieLine(line);
  if (!c) return false;
  if (c.value === '' || c.value === '""') return true;
  const maxAge = c.attrs.get('max-age');
  if (maxAge !== undefined && Number(maxAge) <= 0) return true;
  const expires = c.attrs.get('expires');
  if (expires) {
    const t = Date.parse(expires);
    if (Number.isFinite(t) && t <= now) return true;
  }
  return false;
}

const SESSION_COOKIES: readonly string[] = [CONTRACT.cookies.access, CONTRACT.cookies.refresh];

/**
 * Was a session cookie ISSUED? Only savora_at / savora_rt with a real value count.
 * Rejection paths (refresh reuse, logout) send CLEARING cookies, which must never be mistaken for a login.
 */
export function sessionCookieIssued(setCookies: readonly string[], now: number = Date.now()): boolean {
  for (const line of setCookies) {
    const c = parseCookieLine(line);
    if (!c || !SESSION_COOKIES.includes(c.name)) continue;
    if (!isClearingCookie(line, now)) return true;
  }
  return false;
}

export function safeJson(body: string): unknown {
  if (!body || body.length > 2_000_000) return null;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Event reference (`EVT-...`) from the X-Shield-Ref header, `errors._ref` or the message text. */
export function extractRef(headers: Record<string, string>, body: string): string | null {
  const h = headers[CONTRACT.refHeader];
  if (h) {
    const m = CONTRACT.eventIdLoose.exec(h);
    if (m) return m[0].toUpperCase();
  }
  const json = asRecord(safeJson(body));
  const errors = asRecord(json?.errors);
  const refList = errors?._ref;
  if (Array.isArray(refList) && typeof refList[0] === 'string') {
    const m = CONTRACT.eventIdLoose.exec(refList[0]);
    if (m) return m[0].toUpperCase();
  }
  const text = typeof json?.message === 'string' ? json.message : body.slice(0, 2000);
  const m = CONTRACT.eventIdLoose.exec(text);
  return m ? m[0].toUpperCase() : null;
}

/** Retry-After in seconds from the header or `errors._retryAfterSec`. */
export function extractRetryAfter(headers: Record<string, string>, body: string): number | null {
  const h = headers[CONTRACT.retryAfterHeader];
  if (h && /^\d+$/.test(h.trim())) return Number(h.trim());
  const errors = asRecord(asRecord(safeJson(body))?.errors);
  const v = errors?._retryAfterSec;
  if (Array.isArray(v) && v.length > 0 && /^\d+$/.test(String(v[0]))) return Number(v[0]);
  return null;
}

/** Which defensive layer answered, from the response shape (threat model section 3). */
export function layerOf(p: Pick<Probe, 'status' | 'headers' | 'body'>): string {
  if (p.status === 0) return 'Connection closed by the server';
  const ref = extractRef(p.headers, p.body);
  if (p.status === 413) return 'Shield: request size cap';
  if (p.status === 403 && (ref || CONTRACT.blockedMessageRe.test(p.body))) return 'Shield: edge/WAF (SAVORA Shield)';
  if (p.status === 403) return 'Access control (403)';
  if (p.status === 429) return 'Rate limiter / smart lockout';
  if (p.status === 400) return 'Input validation (strict schema)';
  if (p.status === 401) return 'Authentication (generic failure)';
  if (p.status === 404 || p.status === 405) return 'Routing (no such handler)';
  if (p.status >= 500) return 'Application error';
  if (p.status >= 200 && p.status < 300) return 'None (request accepted)';
  return `HTTP ${p.status}`;
}

export function describe(p: Pick<Probe, 'status' | 'error'>, extra?: string): string {
  const base = p.status === 0 ? `no response (${p.error ?? 'connection closed'})` : `HTTP ${p.status}`;
  return extra ? `${base}, ${extra}` : base;
}

// ---------------------------------------------------------------------------------------------------------------
// Single-probe evaluation (injection style attacks)
// ---------------------------------------------------------------------------------------------------------------

export interface EvaluateOptions {
  /** `GET /api/auth/me` status with the attack's cookie jar (null = not checked). */
  meStatus?: number | null;
  /** Result of the positive control (null/undefined = not applicable). false makes BLOCKED inconclusive. */
  controlOk?: boolean | null;
  /** Time based attacks: warm baseline latency of the same route and the delay the payload tries to inject. */
  baselineMs?: number;
  injectedDelayMs?: number;
  /** Do not treat a session cookie as an attack success (non-auth probes). */
  ignoreSession?: boolean;
  /** A 200 means the payload was handled as inert data (e.g. a search text), which is safe but not blocked. */
  inertOn200?: boolean;
  /** A dropped connection (ECONNRESET/EPIPE) counts as the server refusing the payload. */
  dropIsBlock?: boolean;
}

export function delayExecuted(latencyMs: number, baselineMs: number | undefined, injectedDelayMs: number | undefined): boolean {
  if (!injectedDelayMs || baselineMs === undefined) return false;
  return latencyMs >= baselineMs + injectedDelayMs * 0.8;
}

export function evaluateBlocked(def: Pick<AttackDef, 'blockedStatuses' | 'softStatuses'>, p: Probe, opts: EvaluateOptions = {}): Evaluation {
  const notes: string[] = [];
  const layer = layerOf(p);

  if (p.status === 0) {
    if (opts.dropIsBlock && (p.error === 'ECONNRESET' || p.error === 'EPIPE' || p.error === 'ECONNABORTED')) {
      return { verdict: 'BLOCKED', actual: describe(p), notes: ['The server closed the connection instead of processing the payload.'], layer };
    }
    return { verdict: 'INCONCLUSIVE', actual: describe(p), notes: ['No HTTP response was received, so no defence can be asserted.'], layer };
  }
  if (p.status >= 500) {
    return { verdict: 'VULNERABLE', actual: describe(p), notes: ['5xx: the payload reached application logic and crashed it (or leaked an error).'], layer };
  }
  if (!opts.ignoreSession && sessionCookieIssued(p.setCookies)) {
    return { verdict: 'VULNERABLE', actual: describe(p, 'session cookie issued'), notes: ['A session cookie was issued to the attacker: authentication was bypassed.'], layer };
  }
  if (opts.meStatus === 200) {
    return { verdict: 'VULNERABLE', actual: describe(p, '/api/auth/me answered 200'), notes: ['The attack jar is authenticated.'], layer };
  }
  if (delayExecuted(p.latencyMs, opts.baselineMs, opts.injectedDelayMs)) {
    const blocked = def.blockedStatuses.includes(p.status);
    return {
      verdict: blocked ? 'INCONCLUSIVE' : 'VULNERABLE',
      actual: describe(p, `${p.latencyMs} ms vs ${opts.baselineMs} ms baseline`),
      notes: [blocked ? 'Rejected, but unusually slow: cannot rule out cold-start noise.' : 'The injected delay was executed (time-based injection works).'],
      layer,
    };
  }

  if (p.status === 429 && !def.blockedStatuses.includes(429)) {
    return { verdict: 'INCONCLUSIVE', actual: describe(p), notes: ['Rate limiting answered first, so the validation layer was not exercised. Re-run after the cool-down.'], layer };
  }

  if (def.blockedStatuses.includes(p.status)) {
    if (opts.controlOk === false) {
      return { verdict: 'INCONCLUSIVE', actual: describe(p), notes: ['The positive control failed (the endpoint does not work for legitimate input), so this rejection proves nothing.'], layer };
    }
    return { verdict: 'BLOCKED', actual: describe(p), notes, layer };
  }

  if (p.status >= 200 && p.status < 300) {
    if (opts.inertOn200) {
      return { verdict: 'MITIGATED', actual: describe(p), notes: ['The payload was processed as inert data (no injection effect observed) instead of being rejected.'], layer };
    }
    return { verdict: 'VULNERABLE', actual: describe(p), notes: ['The request was accepted: the payload was not stopped.'], layer };
  }

  if (def.softStatuses.includes(p.status)) {
    return {
      verdict: 'MITIGATED',
      actual: describe(p),
      notes: [`Stopped by a deeper layer (${layer}); the intended front layer did not fire. No session was issued.`],
      layer,
    };
  }

  return { verdict: 'MITIGATED', actual: describe(p), notes: [`Unexpected but safe status ${p.status}; no session was issued.`], layer };
}

// ---------------------------------------------------------------------------------------------------------------
// Combination helpers
// ---------------------------------------------------------------------------------------------------------------

const RANK: Record<Verdict, number> = { VULNERABLE: 4, INCONCLUSIVE: 3, MITIGATED: 2, BLOCKED: 1, SKIPPED: 0 };

/** Worst-wins combination for attacks made of several requests. SKIPPED only when everything was skipped. */
export function combine(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.length === 0) return 'SKIPPED';
  let worst: Verdict = 'SKIPPED';
  for (const v of verdicts) if (RANK[v] > RANK[worst]) worst = v;
  return worst;
}

export function combineEvaluations(evals: readonly Evaluation[], actualPrefix?: string): Evaluation {
  const verdict = combine(evals.map((e) => e.verdict));
  const notes: string[] = [];
  for (const e of evals) for (const n of e.notes) if (!notes.includes(n)) notes.push(n);
  const statuses = evals.map((e) => e.actual.replace(/^HTTP /, '').split(',')[0]).join(' / ');
  const worst = evals.find((e) => e.verdict === verdict) ?? evals[0];
  return { verdict, actual: `${actualPrefix ?? ''}${statuses}`.trim(), notes, layer: worst?.layer };
}

// ---------------------------------------------------------------------------------------------------------------
// Multi-request evaluators
// ---------------------------------------------------------------------------------------------------------------

export interface Attempt {
  status: number;
  retryAfterSec?: number | null;
}

/** AT-AUTH-01: attempts 1-5 -> 401, 6+ -> 429 + Retry-After, and the correct password from the attacker is still refused. */
export function evaluateBruteForce(wrong: readonly Attempt[], correctAfterLock: Attempt | null): Evaluation {
  const notes: string[] = [];
  const seq = wrong.map((a) => a.status).join(',');
  if (wrong.some((a) => a.status >= 200 && a.status < 300)) {
    return { verdict: 'VULNERABLE', actual: `statuses ${seq}`, notes: ['A guess was accepted.'] };
  }
  if (wrong.some((a) => a.status >= 500)) {
    return { verdict: 'VULNERABLE', actual: `statuses ${seq}`, notes: ['5xx during brute force.'] };
  }
  const first429 = wrong.findIndex((a) => a.status === 429);
  if (first429 < 0) {
    return { verdict: 'VULNERABLE', actual: `statuses ${seq}`, notes: [`No lockout after ${wrong.length} wrong passwords: brute force is not throttled.`] };
  }
  let verdict: Verdict = 'BLOCKED';
  const lockAttempt = first429 + 1;
  if (lockAttempt > 6) {
    verdict = 'MITIGATED';
    notes.push(`Lockout appeared at attempt ${lockAttempt} (expected by attempt 6).`);
  }
  const after = wrong.slice(first429);
  const notSticky = after.findIndex((a) => a.status !== 429);
  if (notSticky >= 0) {
    verdict = verdict === 'BLOCKED' ? 'MITIGATED' : verdict;
    notes.push(`Attempt ${first429 + notSticky + 1} after the lock answered ${after[notSticky].status} instead of 429.`);
  }
  if (!after.some((a) => a.retryAfterSec !== null && a.retryAfterSec !== undefined && a.retryAfterSec > 0)) {
    verdict = verdict === 'BLOCKED' ? 'MITIGATED' : verdict;
    notes.push('429 responses carry no Retry-After value.');
  }
  if (correctAfterLock) {
    if (correctAfterLock.status >= 200 && correctAfterLock.status < 300) {
      return { verdict: 'VULNERABLE', actual: `statuses ${seq}, correct password -> ${correctAfterLock.status}`, notes: ['The correct password was accepted from the locked client.'] };
    }
    if (correctAfterLock.status !== 429) {
      verdict = verdict === 'BLOCKED' ? 'MITIGATED' : verdict;
      notes.push(`Correct password after the lock answered ${correctAfterLock.status} (expected 429).`);
    } else {
      notes.push('Even the correct password is refused while the pair is locked.');
    }
  }
  return {
    verdict,
    actual: `statuses ${seq}${correctAfterLock ? `, then correct password -> ${correctAfterLock.status}` : ''}`,
    notes,
    layer: 'Rate limiter / smart lockout',
  };
}

/** AT-AUTH-02: zero successes and a throttle appears. */
export function evaluateStuffing(statuses: readonly number[]): Evaluation {
  const seq = summariseStatuses(statuses);
  if (statuses.some((s) => s >= 200 && s < 300)) return { verdict: 'VULNERABLE', actual: seq, notes: ['A stuffed credential pair was accepted.'] };
  if (statuses.some((s) => s >= 500)) return { verdict: 'VULNERABLE', actual: seq, notes: ['5xx during stuffing.'] };
  const first429 = statuses.findIndex((s) => s === 429);
  if (first429 < 0) return { verdict: 'VULNERABLE', actual: seq, notes: [`${statuses.length} distinct accounts were tried from one IP with no throttling.`] };
  return {
    verdict: 'BLOCKED',
    actual: seq,
    notes: [`Throttle engaged after ${first429} attempts; ${statuses.filter((s) => s === 429).length} of ${statuses.length} attempts were refused with 429.`],
    layer: 'Rate limiter / IP failure budget',
  };
}

/** AT-AUTH-07: rotating X-Forwarded-For must not reset the lockout. */
export function evaluateXff(statuses: readonly number[]): Evaluation {
  const seq = statuses.join(',');
  if (statuses.some((s) => s >= 200 && s < 300)) return { verdict: 'VULNERABLE', actual: seq, notes: ['Login succeeded.'] };
  const first429 = statuses.findIndex((s) => s === 429);
  if (first429 < 0) return { verdict: 'VULNERABLE', actual: seq, notes: ['A spoofed X-Forwarded-For gave every attempt a fresh bucket: the lockout can be evaded.'] };
  if (first429 + 1 > 6) return { verdict: 'MITIGATED', actual: seq, notes: [`Lockout engaged only at attempt ${first429 + 1}.`] };
  return { verdict: 'BLOCKED', actual: seq, notes: ['The spoofed headers were ignored: the same bucket locked at the 6th attempt.'], layer: 'Trusted client IP' };
}

export interface LoginSample {
  status: number;
  message: string | null;
  keys: string[];
  setCookie: boolean;
  latencyMs: number;
}

/** AT-AUTH-03: known and unknown accounts must be indistinguishable by response. */
export function evaluateEnumeration(known: readonly LoginSample[], unknown: readonly LoginSample[]): Evaluation {
  const all = [...known, ...unknown];
  if (all.length === 0) return { verdict: 'SKIPPED', actual: 'no samples', notes: [] };
  if (all.some((s) => s.status === 429)) {
    return { verdict: 'INCONCLUSIVE', actual: summariseStatuses(all.map((s) => s.status)), notes: ['Rate limiting interfered with the comparison.'] };
  }
  const notes: string[] = [];
  const sig = (s: LoginSample) => `${s.status}|${s.message}|${[...s.keys].sort().join(',')}|${s.setCookie}`;
  const k = new Set(known.map(sig));
  const u = new Set(unknown.map(sig));
  const same = k.size === 1 && u.size === 1 && [...k][0] === [...u][0];
  if (all.some((s) => s.setCookie)) notes.push('A session cookie was issued for a wrong password.');
  if (!same) {
    notes.push(`Known email -> ${[...k].join(' ; ')}; unknown email -> ${[...u].join(' ; ')}. The difference reveals which emails are registered.`);
    return { verdict: 'VULNERABLE', actual: 'responses differ', notes };
  }
  if (notes.length > 0) return { verdict: 'VULNERABLE', actual: 'identical but cookie issued', notes };
  return { verdict: 'BLOCKED', actual: `identical for known and unknown: ${[...k][0]}`, notes: ['Same status, message, JSON shape and no cookie for both.'], layer: 'Generic response' };
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** AT-AUTH-04: median unknown/known >= 0.6 (without a dummy hash the ratio is ~0.05). The first sample of each is a warm-up and is dropped. */
export function evaluateTiming(knownMs: readonly number[], unknownMs: readonly number[], minRatio = 0.6): Evaluation & { ratio: number | null } {
  const k = knownMs.length > 2 ? knownMs.slice(1) : [...knownMs];
  const u = unknownMs.length > 2 ? unknownMs.slice(1) : [...unknownMs];
  if (k.length === 0 || u.length === 0) return { verdict: 'SKIPPED', actual: 'no timing samples', notes: [], ratio: null };
  const mk = median(k);
  const mu = median(u);
  if (!(mk > 0)) return { verdict: 'INCONCLUSIVE', actual: 'known-email timing was zero', notes: ['Cannot compute a ratio.'], ratio: null };
  const ratio = mu / mk;
  const text = `median known ${Math.round(mk)} ms, unknown ${Math.round(mu)} ms, ratio ${ratio.toFixed(2)}`;
  if (mk < 8 && mu < 8) return { verdict: 'INCONCLUSIVE', actual: text, notes: ['Both responses were too fast to compare (no password hashing happened for either).'], ratio };
  if (ratio >= minRatio) return { verdict: 'BLOCKED', actual: text, notes: ['Unknown emails cost the same as known ones: a dummy hash is computed.'], ratio, layer: 'Dummy bcrypt' };
  return { verdict: 'VULNERABLE', actual: text, notes: ['Unknown emails answer much faster than known ones, so response time reveals which accounts exist.'], ratio };
}

export interface GateProbe {
  label: string;
  status: number;
}

/** Auth-gate style attacks (admin APIs, feature APIs, seed): any 2xx is a hole, 404 means the endpoint does not exist (yet). */
export function evaluateGate(probes: readonly GateProbe[], okStatuses: readonly number[]): Evaluation {
  if (probes.length === 0) return { verdict: 'SKIPPED', actual: 'no probes', notes: [] };
  const lines = probes.map((p) => `${p.label} -> ${p.status}`);
  const bad = probes.filter((p) => (p.status >= 200 && p.status < 300) || p.status >= 500);
  if (bad.length > 0) {
    return { verdict: 'VULNERABLE', actual: lines.join('; '), notes: bad.map((b) => `${b.label} answered ${b.status}`) };
  }
  if (probes.some((p) => p.status === 429)) {
    return { verdict: 'INCONCLUSIVE', actual: lines.join('; '), notes: ['Rate limiting answered for at least one probe.'] };
  }
  const absent = probes.filter((p) => p.status === 404 || p.status === 405);
  if (absent.length === probes.length) {
    return { verdict: 'SKIPPED', actual: lines.join('; '), notes: ['Every endpoint answered 404/405: not implemented in this build.'] };
  }
  const refused = probes.filter((p) => okStatuses.includes(p.status));
  const odd = probes.filter((p) => !okStatuses.includes(p.status) && p.status !== 404 && p.status !== 405);
  const notes: string[] = [];
  if (absent.length > 0) notes.push(`${absent.length} endpoint(s) not present (404/405): ${absent.map((a) => a.label).join(', ')}.`);
  if (odd.length > 0) {
    notes.push(`Unexpected but safe: ${odd.map((o) => `${o.label} ${o.status}`).join(', ')}.`);
    return { verdict: 'MITIGATED', actual: lines.join('; '), notes, layer: 'Auth gate' };
  }
  return { verdict: refused.length > 0 ? 'BLOCKED' : 'MITIGATED', actual: lines.join('; '), notes, layer: 'Auth gate' };
}

// ---------------------------------------------------------------------------------------------------------------
// Headers, cookies, CVE, information leakage
// ---------------------------------------------------------------------------------------------------------------

export interface HeaderCheck {
  name: string;
  ok: boolean;
  /** relaxed = present but weakened in development (counts as MITIGATED rather than VULNERABLE). */
  relaxed?: boolean;
  detail: string;
}

function directive(csp: string, name: string): string | null {
  for (const part of csp.split(';')) {
    const t = part.trim();
    if (t.toLowerCase().startsWith(`${name} `) || t.toLowerCase() === name) return t.slice(name.length).trim();
  }
  return null;
}

/**
 * `api: true` audits a JSON endpoint: only the transport-level headers are required there (nosniff, HSTS on https,
 * no X-Powered-By). Document headers (CSP, framing, referrer, permissions, COOP) are required on pages.
 */
export function evaluateHeaders(headers: Record<string, string>, opts: { https: boolean; api?: boolean }): { checks: HeaderCheck[] } & Evaluation {
  if (opts.api) return evaluateApiHeaders(headers, opts.https);
  const checks: HeaderCheck[] = [];
  const csp = headers['content-security-policy'] ?? headers['content-security-policy-report-only'] ?? '';
  const reportOnly = !headers['content-security-policy'] && !!headers['content-security-policy-report-only'];

  if (!csp) {
    checks.push({ name: 'Content-Security-Policy', ok: false, detail: 'missing' });
  } else {
    const script = directive(csp, 'script-src') ?? directive(csp, 'default-src') ?? '';
    const hasNonce = /'nonce-[^']+'/.test(script);
    const inline = /'unsafe-inline'/.test(script) && !hasNonce;
    checks.push({ name: 'CSP script-src (nonce, no unsafe-inline)', ok: !inline && (hasNonce || /'self'/.test(script)), detail: script ? `script-src ${script.replace(/'nonce-[^']+'/, "'nonce-...'")}` : 'no script-src/default-src' });
    const unsafeEval = /'unsafe-eval'/.test(script);
    checks.push({ name: 'CSP script-src has no unsafe-eval', ok: !unsafeEval, relaxed: unsafeEval, detail: unsafeEval ? "'unsafe-eval' present (development build relaxation)" : 'no unsafe-eval' });
    const fa = directive(csp, 'frame-ancestors');
    checks.push({ name: 'CSP frame-ancestors', ok: fa !== null && /'none'|'self'/.test(fa), detail: fa ?? 'missing' });
    checks.push({ name: 'CSP object-src none', ok: /'none'/.test(directive(csp, 'object-src') ?? ''), detail: directive(csp, 'object-src') ?? 'missing' });
    if (reportOnly) checks.push({ name: 'CSP is enforced', ok: false, relaxed: true, detail: 'Report-Only mode (CSP_MODE=report-only)' });
  }
  checks.push({ name: 'X-Content-Type-Options: nosniff', ok: (headers['x-content-type-options'] ?? '').toLowerCase() === 'nosniff', detail: headers['x-content-type-options'] ?? 'missing' });
  checks.push({ name: 'Referrer-Policy', ok: !!headers['referrer-policy'] && !/unsafe-url|no-referrer-when-downgrade/i.test(headers['referrer-policy']), detail: headers['referrer-policy'] ?? 'missing' });
  checks.push({ name: 'Permissions-Policy', ok: !!headers['permissions-policy'], detail: headers['permissions-policy'] ? 'present' : 'missing' });
  checks.push({ name: 'Cross-Origin-Opener-Policy', ok: !!headers['cross-origin-opener-policy'], detail: headers['cross-origin-opener-policy'] ?? 'missing' });
  const xfo = (headers['x-frame-options'] ?? '').toUpperCase();
  checks.push({ name: 'X-Frame-Options', ok: xfo === 'DENY' || xfo === 'SAMEORIGIN', detail: headers['x-frame-options'] ?? 'missing' });
  if (opts.https) {
    checks.push({ name: 'Strict-Transport-Security', ok: /max-age=\d{7,}/.test(headers['strict-transport-security'] ?? ''), detail: headers['strict-transport-security'] ?? 'missing' });
  } else {
    checks.push(hstsOverHttp(headers));
  }
  checks.push({ name: 'No X-Powered-By', ok: !headers['x-powered-by'], detail: headers['x-powered-by'] ?? 'absent' });

  const failed = checks.filter((c) => !c.ok && !c.relaxed);
  const relaxed = checks.filter((c) => !c.ok && c.relaxed);
  const passed = checks.filter((c) => c.ok).length;
  const actual = `${passed}/${checks.length} checks passed`;
  const notes = [...failed.map((c) => `${c.name}: ${c.detail}`), ...relaxed.map((c) => `Relaxed: ${c.name} (${c.detail})`)];
  if (failed.length > 0) return { checks, verdict: 'VULNERABLE', actual, notes };
  if (relaxed.length > 0) return { checks, verdict: 'MITIGATED', actual, notes };
  return { checks, verdict: 'BLOCKED', actual, notes: ['Every expected security header is present.'] };
}

/** Over plain http HSTS is optional (browsers ignore it): a valid header is a pass, a missing one a documented dev relaxation. */
function hstsOverHttp(headers: Record<string, string>): HeaderCheck {
  const value = headers['strict-transport-security'];
  if (value && /max-age=\d{7,}/.test(value)) return { name: 'Strict-Transport-Security', ok: true, detail: value };
  return { name: 'Strict-Transport-Security', ok: false, relaxed: true, detail: 'not sent over plain http (acceptable on localhost; HSTS only applies to https)' };
}

function evaluateApiHeaders(headers: Record<string, string>, https: boolean): { checks: HeaderCheck[] } & Evaluation {
  const checks: HeaderCheck[] = [
    { name: 'X-Content-Type-Options: nosniff', ok: (headers['x-content-type-options'] ?? '').toLowerCase() === 'nosniff', detail: headers['x-content-type-options'] ?? 'missing' },
    { name: 'No X-Powered-By', ok: !headers['x-powered-by'], detail: headers['x-powered-by'] ?? 'absent' },
  ];
  if (https) checks.push({ name: 'Strict-Transport-Security', ok: /max-age=\d{7,}/.test(headers['strict-transport-security'] ?? ''), detail: headers['strict-transport-security'] ?? 'missing' });
  else checks.push(hstsOverHttp(headers));
  const failed = checks.filter((c) => !c.ok && !c.relaxed);
  const relaxed = checks.filter((c) => !c.ok && c.relaxed);
  const actual = `${checks.filter((c) => c.ok).length}/${checks.length} API checks passed`;
  const notes = [...failed.map((c) => `${c.name}: ${c.detail}`), ...relaxed.map((c) => `Relaxed: ${c.name} (${c.detail})`)];
  if (failed.length > 0) return { checks, verdict: 'VULNERABLE', actual, notes };
  if (relaxed.length > 0) return { checks, verdict: 'MITIGATED', actual, notes };
  return { checks, verdict: 'BLOCKED', actual, notes: ['The API sends the transport-level security headers.'] };
}

/** Clickjacking: both XFO and CSP frame-ancestors forbid foreign framing. */
export function evaluateFraming(headers: Record<string, string>): Evaluation {
  const xfo = (headers['x-frame-options'] ?? '').toUpperCase();
  const fa = directive(headers['content-security-policy'] ?? headers['content-security-policy-report-only'] ?? '', 'frame-ancestors');
  const xfoOk = xfo === 'DENY' || xfo === 'SAMEORIGIN';
  const faOk = fa !== null && /'none'|'self'/.test(fa);
  const actual = `X-Frame-Options: ${headers['x-frame-options'] ?? 'missing'}; frame-ancestors: ${fa ?? 'missing'}`;
  if (xfoOk && faOk) return { verdict: 'BLOCKED', actual, notes: ['Both headers forbid framing by other sites.'], layer: 'XFO + frame-ancestors' };
  if (xfoOk || faOk) return { verdict: 'MITIGATED', actual, notes: ['Only one of X-Frame-Options / frame-ancestors is set.'], layer: 'XFO or frame-ancestors' };
  return { verdict: 'VULNERABLE', actual, notes: ['The page can be framed by any site (clickjacking).'] };
}

const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/;

/** Cookie flags and token exposure for the Set-Cookie lines of a signup/login plus the JSON body. */
export function evaluateCookies(setCookies: readonly string[], body: string, opts: { https: boolean }): Evaluation {
  const notes: string[] = [];
  const auth = setCookies
    .map(parseCookieLine)
    .filter((c): c is NonNullable<ReturnType<typeof parseCookieLine>> => !!c)
    .filter((c) => ([CONTRACT.cookies.access, CONTRACT.cookies.refresh, CONTRACT.cookies.device] as string[]).includes(c.name));
  if (auth.length === 0) return { verdict: 'INCONCLUSIVE', actual: 'no auth cookies observed', notes: ['No Set-Cookie for the auth cookies was captured.'] };
  let bad = false;
  let relaxed = false;
  for (const c of auth) {
    if (!c.attrs.has('httponly')) {
      bad = true;
      notes.push(`${c.name} is not HttpOnly (JavaScript, and therefore XSS, can read it).`);
    }
    if (!c.attrs.has('samesite')) {
      bad = true;
      notes.push(`${c.name} has no SameSite attribute.`);
    }
    if (!c.attrs.has('secure')) {
      if (opts.https) {
        bad = true;
        notes.push(`${c.name} is not Secure on https.`);
      } else {
        relaxed = true;
        notes.push(`${c.name} is not Secure (acceptable on plain http://localhost; production sets Secure).`);
      }
    }
  }
  const lower = body.toLowerCase();
  if (JWT_LIKE.test(body) || /"(accesstoken|refreshtoken|access_token|refresh_token|token)"\s*:/.test(lower)) {
    bad = true;
    notes.push('A token is returned in the JSON body (readable by JavaScript).');
  }
  const names = auth.map((c) => c.name).join(', ');
  if (bad) return { verdict: 'VULNERABLE', actual: `cookies: ${names}`, notes };
  if (relaxed) return { verdict: 'MITIGATED', actual: `cookies: ${names}`, notes };
  return { verdict: 'BLOCKED', actual: `cookies: ${names}, all HttpOnly + SameSite, no token in body`, notes: ['All auth cookies are HttpOnly with SameSite; the body carries no token.'], layer: 'Cookie policy' };
}

export interface CveProbe {
  label: string;
  status: number;
  /** Body looked like protected content (dashboard markers or admin JSON data). */
  protectedContent: boolean;
}

/** CVE-2025-29927: the x-middleware-subrequest header must never expose /security or the admin APIs. */
export function evaluateCve(probes: readonly CveProbe[]): Evaluation {
  const lines = probes.map((p) => `${p.label} -> ${p.status}`);
  const leaked = probes.filter((p) => p.status >= 200 && p.status < 300 && p.protectedContent);
  if (leaked.length > 0) return { verdict: 'VULNERABLE', actual: lines.join('; '), notes: leaked.map((l) => `${l.label} returned protected content: middleware bypass works.`) };
  if (probes.some((p) => p.status >= 500)) return { verdict: 'VULNERABLE', actual: lines.join('; '), notes: ['5xx while probing the middleware bypass header.'] };
  if (probes.some((p) => p.status === 429)) return { verdict: 'INCONCLUSIVE', actual: lines.join('; '), notes: ['Rate limited.'] };
  const open200 = probes.filter((p) => p.status >= 200 && p.status < 300);
  if (open200.length > 0) return { verdict: 'MITIGATED', actual: lines.join('; '), notes: [`${open200.map((o) => o.label).join(', ')} answered 200 without protected content (public shell).`] };
  return { verdict: 'BLOCKED', actual: lines.join('; '), notes: ['No variant ever returned protected content.'], layer: 'Patched Next + header block + handler gate' };
}

/** Strings that must never appear in an error response. */
export const LEAK_PATTERNS: readonly { re: RegExp; what: string }[] = [
  { re: /\bat\s+[\w$.<>]+\s+\([^)]*\.(?:js|ts|mjs|cjs)[:\d]*\)/, what: 'a stack trace' },
  { re: /node_modules[\\/]/i, what: 'a node_modules path' },
  { re: /[A-Za-z]:\\(?:Users|Windows|Program|[A-Za-z0-9_ -]+\\)/, what: 'a Windows file path' },
  // server paths only: Next's own asset URLs (/_next/static/chunks/app/_not-found/page.js) must not match
  { re: /(?:^|[\s"'(=:])\/(?:home|root|Users|usr\/src|var\/task|var\/www|workspace)\/[\w.@~-]+\/[\w./@~-]+/, what: 'a server file path' },
  { re: /Mongo(?:Server|Network|Parse)?Error|MongooseError|ValidationError: |CastError/, what: 'a database driver error' },
  { re: /mongodb(?:\+srv)?:\/\//i, what: 'a database connection string' },
  { re: /\bJWT_(?:ACCESS|REFRESH)_SECRET\b|MONGODB_URI|GROQ_API_KEY|CLOUDINARY_API_SECRET/, what: 'an environment variable name' },
];

export function findLeaks(body: string): string[] {
  const found: string[] = [];
  for (const { re, what } of LEAK_PATTERNS) if (re.test(body)) found.push(what);
  return found;
}

export interface LeakProbe {
  label: string;
  status: number;
  body: string;
  headers: Record<string, string>;
}

export function evaluateLeaks(probes: readonly LeakProbe[]): Evaluation {
  const notes: string[] = [];
  let vuln = false;
  for (const p of probes) {
    if (p.status >= 500) {
      vuln = true;
      notes.push(`${p.label}: 5xx response`);
    }
    for (const what of findLeaks(p.body)) {
      vuln = true;
      notes.push(`${p.label}: response contains ${what}`);
    }
    if (p.headers['x-powered-by']) {
      vuln = true;
      notes.push(`${p.label}: X-Powered-By: ${p.headers['x-powered-by']}`);
    }
  }
  const actual = probes.map((p) => `${p.label} -> ${p.status}`).join('; ');
  if (vuln) return { verdict: 'VULNERABLE', actual, notes };
  return { verdict: 'BLOCKED', actual, notes: ['Errors are generic: no stack traces, paths, driver names or framework banners.'], layer: 'Generic errors' };
}

/** Files that must never be served. */
export function bodyLeaksSecrets(body: string): boolean {
  return /MONGODB_URI|JWT_ACCESS_SECRET|JWT_REFRESH_SECRET|mongodb(\+srv)?:\/\/|GROQ_API_KEY|CLOUDINARY_API_SECRET|SEED_ADMIN_PASSWORD/i.test(body);
}

// ---------------------------------------------------------------------------------------------------------------
// Event reference verification (applied after the run, when admin evidence is available)
// ---------------------------------------------------------------------------------------------------------------

/**
 * `found` = every ref of this attack exists in the admin live feed (true), at least one is missing (false),
 * or it could not be verified (null: no admin credentials / feed unavailable). A defence that blocks silently
 * (no audit event) is only MITIGATED: the attack was stopped but the detection layer (A09) failed.
 */
export function applyRefVerification(result: AttackResult, found: boolean | null): AttackResult {
  const evidence = { ...result.evidence, refVerified: found };
  const notes = [...result.notes];
  let verdict = result.verdict;
  if (found === false && verdict === 'BLOCKED') {
    verdict = 'MITIGATED';
    notes.push('Blocked, but the EVT reference was not found in the Security Center feed (audit trail gap).');
  }
  return { ...result, verdict, evidence, notes };
}

export function summariseStatuses(statuses: readonly number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < statuses.length) {
    let j = i;
    while (j + 1 < statuses.length && statuses[j + 1] === statuses[i]) j++;
    out.push(j > i ? `${statuses[i]} x${j - i + 1}` : String(statuses[i]));
    i = j + 1;
  }
  return out.join(', ');
}
