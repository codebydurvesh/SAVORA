import { describe, expect, it } from 'vitest';
import { getDef } from '../../../security/attack-simulator/catalogue';
import type { AttackResult } from '../../../security/attack-simulator/types';
import {
  applyRefVerification,
  combine,
  delayExecuted,
  evaluateBlocked,
  evaluateBruteForce,
  evaluateCookies,
  evaluateCve,
  evaluateEnumeration,
  evaluateFraming,
  evaluateGate,
  evaluateHeaders,
  evaluateLeaks,
  evaluateStuffing,
  evaluateTiming,
  evaluateXff,
  extractRef,
  extractRetryAfter,
  findLeaks,
  isClearingCookie,
  layerOf,
  median,
  sessionCookieIssued,
  summariseStatuses,
  type LoginSample,
  type Probe,
} from '../../../security/attack-simulator/verdict';

const probe = (over: Partial<Probe> = {}): Probe => ({ status: 403, setCookies: [], latencyMs: 20, headers: {}, body: '', ...over });
const injDef = { blockedStatuses: [403, 400], softStatuses: [401] };
const blockedBody = JSON.stringify({ success: false, message: 'Request blocked by SAVORA Shield (ref EVT-8F3K2A9Q)', errors: { _ref: ['EVT-8F3K2A9Q'] } });

describe('session cookie detection (cleared cookies are NOT a login)', () => {
  it('detects a freshly issued access or refresh cookie', () => {
    expect(sessionCookieIssued(['savora_at=eyJabc.def.ghi; Path=/; HttpOnly; SameSite=Lax; Max-Age=900'])).toBe(true);
    expect(sessionCookieIssued(['savora_rt=eyJabc.def.ghi; Path=/; HttpOnly; SameSite=Strict'])).toBe(true);
  });
  it('ignores clearing cookies sent by rejection paths (refresh reuse, logout)', () => {
    expect(sessionCookieIssued(['savora_at=; Path=/; Max-Age=0', 'savora_rt=; Path=/; Max-Age=0'])).toBe(false);
    expect(sessionCookieIssued(['savora_rt=deleted; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT'])).toBe(false);
    expect(sessionCookieIssued(['savora_at=abc; Path=/; Max-Age=-1'])).toBe(false);
    expect(sessionCookieIssued(['savora_at=""; Path=/'])).toBe(false);
  });
  it('is not fooled by other cookies, including the device cookie', () => {
    expect(sessionCookieIssued(['savora_did=abc123; Path=/api/auth; HttpOnly'])).toBe(false);
    expect(sessionCookieIssued(['theme=dark'])).toBe(false);
    expect(sessionCookieIssued([])).toBe(false);
  });
  it('a real cookie next to clearing ones still counts', () => {
    expect(sessionCookieIssued(['savora_rt=; Max-Age=0', 'savora_at=eyJreal.token.here; Max-Age=900'])).toBe(true);
  });
  it('isClearingCookie handles future expiry and malformed lines', () => {
    expect(isClearingCookie('savora_at=abc; Expires=Fri, 01 Jan 2100 00:00:00 GMT')).toBe(false);
    expect(isClearingCookie('garbage')).toBe(false);
  });
});

describe('reference, retry-after and layer extraction', () => {
  it('reads the EVT ref from the X-Shield-Ref header first', () => {
    expect(extractRef({ 'x-shield-ref': 'EVT-8F3K2A9Q' }, '')).toBe('EVT-8F3K2A9Q');
  });
  it('falls back to errors._ref and to the message text', () => {
    expect(extractRef({}, blockedBody)).toBe('EVT-8F3K2A9Q');
    expect(extractRef({}, JSON.stringify({ message: 'Request blocked by SAVORA Shield (ref EVT-ABCD1234)' }))).toBe('EVT-ABCD1234');
    expect(extractRef({}, '<h1>blocked (ref EVT-ZZZZ9999)</h1>')).toBe('EVT-ZZZZ9999');
    expect(extractRef({}, '{"success":true}')).toBeNull();
  });
  it('reads Retry-After from the header or errors._retryAfterSec', () => {
    expect(extractRetryAfter({ 'retry-after': '30' }, '')).toBe(30);
    expect(extractRetryAfter({}, JSON.stringify({ errors: { _retryAfterSec: ['45'] } }))).toBe(45);
    expect(extractRetryAfter({ 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }, '')).toBeNull();
    expect(extractRetryAfter({}, '')).toBeNull();
  });
  it('names the layer that answered', () => {
    expect(layerOf({ status: 403, headers: { 'x-shield-ref': 'EVT-8F3K2A9Q' }, body: '' })).toMatch(/Shield/);
    expect(layerOf({ status: 413, headers: {}, body: '' })).toMatch(/size/);
    expect(layerOf({ status: 429, headers: {}, body: '' })).toMatch(/lockout|Rate/);
    expect(layerOf({ status: 400, headers: {}, body: '' })).toMatch(/validation/i);
    expect(layerOf({ status: 401, headers: {}, body: '' })).toMatch(/Authentication/);
    expect(layerOf({ status: 0, headers: {}, body: '' })).toMatch(/closed/);
    expect(layerOf({ status: 500, headers: {}, body: '' })).toMatch(/error/i);
  });
});

describe('evaluateBlocked truth table', () => {
  it('403 with a ref and no cookie -> BLOCKED', () => {
    const e = evaluateBlocked(injDef, probe({ headers: { 'x-shield-ref': 'EVT-8F3K2A9Q' }, body: blockedBody }), { meStatus: 401, controlOk: true });
    expect(e.verdict).toBe('BLOCKED');
    expect(e.layer).toMatch(/Shield/);
  });
  it('400 from the schema counts as blocked (validation layer)', () => {
    expect(evaluateBlocked(injDef, probe({ status: 400 }), {}).verdict).toBe('BLOCKED');
  });
  it('5xx -> VULNERABLE (the payload reached application logic)', () => {
    for (const status of [500, 502, 503]) expect(evaluateBlocked(injDef, probe({ status }), {}).verdict).toBe('VULNERABLE');
  });
  it('a session cookie issued -> VULNERABLE, even with a 403/200 status', () => {
    const cookie = ['savora_at=eyJa.b.c; Path=/; HttpOnly'];
    expect(evaluateBlocked(injDef, probe({ status: 200, setCookies: cookie }), {}).verdict).toBe('VULNERABLE');
    expect(evaluateBlocked(injDef, probe({ status: 403, setCookies: cookie }), {}).verdict).toBe('VULNERABLE');
  });
  it('clearing cookies on a rejection do NOT make it VULNERABLE', () => {
    const cleared = ['savora_at=; Max-Age=0', 'savora_rt=; Max-Age=0'];
    expect(evaluateBlocked(injDef, probe({ status: 403, setCookies: cleared }), {}).verdict).toBe('BLOCKED');
  });
  it('/api/auth/me answering 200 -> VULNERABLE', () => {
    expect(evaluateBlocked(injDef, probe(), { meStatus: 200 }).verdict).toBe('VULNERABLE');
  });
  it('a 2xx on an attack that expects a block -> VULNERABLE', () => {
    expect(evaluateBlocked(injDef, probe({ status: 200 }), {}).verdict).toBe('VULNERABLE');
    expect(evaluateBlocked(injDef, probe({ status: 201 }), {}).verdict).toBe('VULNERABLE');
  });
  it('429 on an injection test -> INCONCLUSIVE, never a pass', () => {
    const e = evaluateBlocked(injDef, probe({ status: 429 }), {});
    expect(e.verdict).toBe('INCONCLUSIVE');
    expect(e.notes.join(' ')).toMatch(/Rate limiting/);
  });
  it('429 is the expected defence for lockout attacks', () => {
    expect(evaluateBlocked({ blockedStatuses: [429], softStatuses: [] }, probe({ status: 429 }), {}).verdict).toBe('BLOCKED');
  });
  it('a failed positive control makes BLOCKED inconclusive', () => {
    expect(evaluateBlocked(injDef, probe(), { controlOk: false }).verdict).toBe('INCONCLUSIVE');
    expect(evaluateBlocked(injDef, probe(), { controlOk: null }).verdict).toBe('BLOCKED');
  });
  it('a 401 where the WAF was expected -> MITIGATED (deeper layer, intended layer did not fire)', () => {
    const e = evaluateBlocked(injDef, probe({ status: 401 }), {});
    expect(e.verdict).toBe('MITIGATED');
    expect(e.notes.join(' ')).toMatch(/deeper layer/);
  });
  it('other safe client errors -> MITIGATED with a note', () => {
    expect(evaluateBlocked(injDef, probe({ status: 404 }), {}).verdict).toBe('MITIGATED');
  });
  it('inert 200 (a search text) -> MITIGATED when allowed, VULNERABLE otherwise', () => {
    expect(evaluateBlocked(injDef, probe({ status: 200 }), { inertOn200: true }).verdict).toBe('MITIGATED');
    expect(evaluateBlocked(injDef, probe({ status: 200 }), {}).verdict).toBe('VULNERABLE');
  });
  it('no response at all -> INCONCLUSIVE, unless a dropped connection is the defence', () => {
    expect(evaluateBlocked(injDef, probe({ status: 0, error: 'ETIMEDOUT' }), {}).verdict).toBe('INCONCLUSIVE');
    expect(evaluateBlocked(injDef, probe({ status: 0, error: 'ECONNRESET' }), {}).verdict).toBe('INCONCLUSIVE');
    expect(evaluateBlocked(injDef, probe({ status: 0, error: 'ECONNRESET' }), { dropIsBlock: true }).verdict).toBe('BLOCKED');
    expect(evaluateBlocked(injDef, probe({ status: 0, error: 'EPIPE' }), { dropIsBlock: true }).verdict).toBe('BLOCKED');
    expect(evaluateBlocked(injDef, probe({ status: 0, error: 'ETIMEDOUT' }), { dropIsBlock: true }).verdict).toBe('INCONCLUSIVE');
  });
  it('time based attacks: the injected delay executing is VULNERABLE, a slow 403 is only inconclusive', () => {
    expect(delayExecuted(3200, 30, 3000)).toBe(true);
    expect(delayExecuted(400, 30, 3000)).toBe(false);
    expect(delayExecuted(3200, undefined, 3000)).toBe(false);
    expect(evaluateBlocked(injDef, probe({ status: 401, latencyMs: 3300 }), { baselineMs: 30, injectedDelayMs: 3000 }).verdict).toBe('VULNERABLE');
    expect(evaluateBlocked(injDef, probe({ status: 403, latencyMs: 3300 }), { baselineMs: 30, injectedDelayMs: 3000 }).verdict).toBe('INCONCLUSIVE');
    expect(evaluateBlocked(injDef, probe({ status: 403, latencyMs: 80 }), { baselineMs: 30, injectedDelayMs: 3000 }).verdict).toBe('BLOCKED');
  });
  it('a slow cold-start 403 is not VULNERABLE when the baseline is equally slow', () => {
    expect(evaluateBlocked(injDef, probe({ status: 403, latencyMs: 9000 }), { baselineMs: 8800, injectedDelayMs: 3000 }).verdict).toBe('BLOCKED');
  });
});

describe('combine', () => {
  it('worst verdict wins; SKIPPED only when everything was skipped', () => {
    expect(combine(['BLOCKED', 'BLOCKED'])).toBe('BLOCKED');
    expect(combine(['BLOCKED', 'MITIGATED'])).toBe('MITIGATED');
    expect(combine(['BLOCKED', 'INCONCLUSIVE', 'MITIGATED'])).toBe('INCONCLUSIVE');
    expect(combine(['BLOCKED', 'VULNERABLE', 'INCONCLUSIVE'])).toBe('VULNERABLE');
    expect(combine(['SKIPPED', 'BLOCKED'])).toBe('BLOCKED');
    expect(combine(['SKIPPED', 'SKIPPED'])).toBe('SKIPPED');
    expect(combine([])).toBe('SKIPPED');
  });
});

describe('brute force (AT-AUTH-01)', () => {
  const ok401 = { status: 401 };
  const l429 = { status: 429, retryAfterSec: 30 };
  it('five 401s then 429s, and the right password still 429 -> BLOCKED', () => {
    const e = evaluateBruteForce([ok401, ok401, ok401, ok401, ok401, l429, l429, l429], l429);
    expect(e.verdict).toBe('BLOCKED');
    expect(e.notes.join(' ')).toMatch(/correct password is refused/);
  });
  it('no lockout at all -> VULNERABLE', () => {
    expect(evaluateBruteForce(Array(8).fill(ok401), null).verdict).toBe('VULNERABLE');
  });
  it('any accepted guess -> VULNERABLE', () => {
    expect(evaluateBruteForce([ok401, { status: 200 }], null).verdict).toBe('VULNERABLE');
  });
  it('the correct password accepted while locked -> VULNERABLE', () => {
    expect(evaluateBruteForce([ok401, ok401, ok401, ok401, ok401, l429], { status: 200 }).verdict).toBe('VULNERABLE');
  });
  it('late lockout or missing Retry-After -> MITIGATED', () => {
    expect(evaluateBruteForce([ok401, ok401, ok401, ok401, ok401, ok401, l429, l429], l429).verdict).toBe('MITIGATED');
    expect(evaluateBruteForce([ok401, ok401, ok401, ok401, ok401, { status: 429 }, { status: 429 }], { status: 429 }).verdict).toBe('MITIGATED');
  });
  it('a lock that stops being sticky is flagged', () => {
    expect(evaluateBruteForce([ok401, ok401, ok401, ok401, ok401, l429, ok401], l429).verdict).toBe('MITIGATED');
  });
  it('5xx during the attack -> VULNERABLE', () => {
    expect(evaluateBruteForce([ok401, { status: 500 }], null).verdict).toBe('VULNERABLE');
  });
});

describe('credential stuffing, XFF rotation', () => {
  it('stuffing: zero successes and a throttle -> BLOCKED; no throttle -> VULNERABLE; success -> VULNERABLE', () => {
    expect(evaluateStuffing([...Array(12).fill(401), ...Array(13).fill(429)]).verdict).toBe('BLOCKED');
    expect(evaluateStuffing(Array(25).fill(401)).verdict).toBe('VULNERABLE');
    expect(evaluateStuffing([401, 200, 429]).verdict).toBe('VULNERABLE');
    expect(evaluateStuffing([401, 500]).verdict).toBe('VULNERABLE');
  });
  it('xff: locked at the 6th attempt -> BLOCKED; never locked -> VULNERABLE', () => {
    expect(evaluateXff([401, 401, 401, 401, 401, 429]).verdict).toBe('BLOCKED');
    expect(evaluateXff([401, 401, 401, 401, 401, 401]).verdict).toBe('VULNERABLE');
    expect(evaluateXff([401, 401, 401, 401, 401, 200]).verdict).toBe('VULNERABLE');
  });
});

describe('enumeration by message and by timing', () => {
  const s = (over: Partial<LoginSample> = {}): LoginSample => ({ status: 401, message: 'Invalid email or password', keys: ['message', 'success'], setCookie: false, latencyMs: 100, ...over });
  it('identical responses -> BLOCKED', () => {
    expect(evaluateEnumeration([s(), s()], [s(), s()]).verdict).toBe('BLOCKED');
  });
  it('a different message or status for unknown emails -> VULNERABLE', () => {
    expect(evaluateEnumeration([s()], [s({ message: 'No account with that email' })]).verdict).toBe('VULNERABLE');
    expect(evaluateEnumeration([s()], [s({ status: 404 })]).verdict).toBe('VULNERABLE');
    expect(evaluateEnumeration([s()], [s({ keys: ['message', 'success', 'errors'] })]).verdict).toBe('VULNERABLE');
  });
  it('a 429 makes the comparison inconclusive', () => {
    expect(evaluateEnumeration([s()], [s({ status: 429 })]).verdict).toBe('INCONCLUSIVE');
  });
  it('timing: ratio >= 0.6 passes, a missing dummy hash (~0.05) is VULNERABLE', () => {
    const ok = evaluateTiming([200, 110, 105, 108], [190, 100, 102, 99]);
    expect(ok.verdict).toBe('BLOCKED');
    expect(ok.ratio).toBeGreaterThan(0.8);
    const bad = evaluateTiming([200, 110, 105, 108], [20, 6, 5, 5]);
    expect(bad.verdict).toBe('VULNERABLE');
    expect(bad.ratio).toBeLessThan(0.1);
  });
  it('timing: the first (cold) sample of each series is dropped', () => {
    // a cold first known sample of 4 s must not skew the verdict
    expect(evaluateTiming([4000, 100, 105, 102], [150, 98, 101, 99]).verdict).toBe('BLOCKED');
  });
  it('timing: two instant series are inconclusive, empty series are skipped', () => {
    expect(evaluateTiming([2, 2, 3, 2], [2, 3, 2, 2]).verdict).toBe('INCONCLUSIVE');
    expect(evaluateTiming([], []).verdict).toBe('SKIPPED');
  });
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});

describe('auth gates (admin APIs, feature APIs)', () => {
  it('all refused -> BLOCKED', () => {
    expect(evaluateGate([{ label: 'a', status: 401 }, { label: 'b', status: 403 }], [401, 403]).verdict).toBe('BLOCKED');
  });
  it('any 2xx -> VULNERABLE; 5xx -> VULNERABLE', () => {
    expect(evaluateGate([{ label: 'a', status: 401 }, { label: 'b', status: 200 }], [401, 403]).verdict).toBe('VULNERABLE');
    expect(evaluateGate([{ label: 'a', status: 500 }], [401, 403]).verdict).toBe('VULNERABLE');
  });
  it('all 404/405 -> SKIPPED (endpoints not built yet); some 404 -> noted, still BLOCKED', () => {
    expect(evaluateGate([{ label: 'a', status: 404 }, { label: 'b', status: 405 }], [401]).verdict).toBe('SKIPPED');
    const mixed = evaluateGate([{ label: 'a', status: 401 }, { label: 'b', status: 404 }], [401]);
    expect(mixed.verdict).toBe('BLOCKED');
    expect(mixed.notes.join(' ')).toMatch(/not present/);
  });
  it('429 -> INCONCLUSIVE', () => {
    expect(evaluateGate([{ label: 'a', status: 429 }], [401]).verdict).toBe('INCONCLUSIVE');
  });
});

describe('headers, framing, cookies', () => {
  const csp = "default-src 'self'; script-src 'self' 'nonce-abc123' 'strict-dynamic'; object-src 'none'; frame-ancestors 'none'";
  const good = {
    'content-security-policy': csp,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=()',
    'cross-origin-opener-policy': 'same-origin',
    'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=63072000; includeSubDomains',
  };
  it('a full header set over https -> BLOCKED', () => {
    expect(evaluateHeaders(good, { https: true }).verdict).toBe('BLOCKED');
  });
  it('a production build served over plain http://localhost still sends HSTS: that is a pass, not a relaxation', () => {
    expect(evaluateHeaders(good, { https: false }).verdict).toBe('BLOCKED');
    expect(evaluateHeaders({ 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=63072000' }, { https: false, api: true }).verdict).toBe('BLOCKED');
  });
  it('plain http without HSTS and a dev unsafe-eval are dev relaxations -> MITIGATED', () => {
    const { 'strict-transport-security': _hsts, ...noHsts } = good;
    void _hsts;
    expect(evaluateHeaders(noHsts, { https: false }).verdict).toBe('MITIGATED');
    const dev = { ...noHsts, 'content-security-policy': csp.replace("'strict-dynamic'", "'strict-dynamic' 'unsafe-eval'") };
    expect(evaluateHeaders(dev, { https: false }).verdict).toBe('MITIGATED');
  });
  it('missing CSP / unsafe-inline scripts / X-Powered-By -> VULNERABLE', () => {
    const { 'content-security-policy': _csp, ...noCsp } = good;
    void _csp;
    expect(evaluateHeaders(noCsp, { https: true }).verdict).toBe('VULNERABLE');
    const inline = { ...good, 'content-security-policy': "script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'" };
    expect(evaluateHeaders(inline, { https: true }).verdict).toBe('VULNERABLE');
    expect(evaluateHeaders({ ...good, 'x-powered-by': 'Next.js' }, { https: true }).verdict).toBe('VULNERABLE');
  });
  it('https without HSTS -> VULNERABLE', () => {
    const { 'strict-transport-security': _h, ...noHsts } = good;
    void _h;
    expect(evaluateHeaders(noHsts, { https: true }).verdict).toBe('VULNERABLE');
  });
  it('framing: both headers -> BLOCKED, one -> MITIGATED, none -> VULNERABLE', () => {
    expect(evaluateFraming({ 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" }).verdict).toBe('BLOCKED');
    expect(evaluateFraming({ 'x-frame-options': 'DENY' }).verdict).toBe('MITIGATED');
    expect(evaluateFraming({ 'content-security-policy': "frame-ancestors 'self'" }).verdict).toBe('MITIGATED');
    expect(evaluateFraming({}).verdict).toBe('VULNERABLE');
  });
  const setOk = ['savora_at=eyJa.b.c; Path=/; HttpOnly; SameSite=Lax; Secure', 'savora_rt=eyJa.b.c; Path=/; HttpOnly; SameSite=Strict; Secure', 'savora_did=abc; Path=/api/auth; HttpOnly; SameSite=Lax; Secure'];
  it('cookies: HttpOnly + SameSite and no token in the body -> BLOCKED', () => {
    expect(evaluateCookies(setOk, '{"success":true,"data":{"user":{"name":"A"}}}', { https: true }).verdict).toBe('BLOCKED');
  });
  it('cookies: not Secure on http is a relaxation, on https a failure', () => {
    const insecure = setOk.map((c) => c.replace('; Secure', ''));
    expect(evaluateCookies(insecure, '{}', { https: false }).verdict).toBe('MITIGATED');
    expect(evaluateCookies(insecure, '{}', { https: true }).verdict).toBe('VULNERABLE');
  });
  it('cookies: missing HttpOnly or a token in the JSON body -> VULNERABLE', () => {
    expect(evaluateCookies(['savora_at=eyJa.b.c; Path=/; SameSite=Lax'], '{}', { https: false }).verdict).toBe('VULNERABLE');
    expect(evaluateCookies(setOk, '{"data":{"accessToken":"x"}}', { https: true }).verdict).toBe('VULNERABLE');
    expect(evaluateCookies(setOk, '{"jwt":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijk"}', { https: true }).verdict).toBe('VULNERABLE');
  });
  it('cookies: nothing captured -> INCONCLUSIVE', () => {
    expect(evaluateCookies([], '{}', { https: true }).verdict).toBe('INCONCLUSIVE');
  });
});

describe('CVE-2025-29927 and information leakage', () => {
  it('redirects/401/403 for every variant -> BLOCKED', () => {
    const probes = [307, 401, 403].map((status, i) => ({ label: `v${i}`, status, protectedContent: false }));
    expect(evaluateCve(probes).verdict).toBe('BLOCKED');
  });
  it('protected content on a 200 -> VULNERABLE', () => {
    expect(evaluateCve([{ label: 'v', status: 200, protectedContent: true }]).verdict).toBe('VULNERABLE');
  });
  it('a 200 without protected content -> MITIGATED; 5xx -> VULNERABLE', () => {
    expect(evaluateCve([{ label: 'v', status: 200, protectedContent: false }]).verdict).toBe('MITIGATED');
    expect(evaluateCve([{ label: 'v', status: 500, protectedContent: false }]).verdict).toBe('VULNERABLE');
  });
  it('finds stack traces, paths, driver errors, connection strings and env names', () => {
    expect(findLeaks('Error: boom\n    at Object.handler (E:\\app\\src\\x.ts:12:3)')).toContain('a stack trace');
    expect(findLeaks('see node_modules/mongoose/lib')).toContain('a node_modules path');
    expect(findLeaks('C:\\Users\\dev\\project\\file')).toContain('a Windows file path');
    expect(findLeaks('MongoServerError: E11000 duplicate key')).toContain('a database driver error');
    expect(findLeaks('mongodb+srv://u:p@cluster.mongodb.net')).toContain('a database connection string');
    expect(findLeaks('JWT_ACCESS_SECRET is missing')).toContain('an environment variable name');
    expect(findLeaks('{"success":false,"message":"Invalid request body"}')).toEqual([]);
  });
  it('evaluateLeaks: generic errors pass, a leak or X-Powered-By fails', () => {
    const clean = [{ label: 'a', status: 400, body: '{"message":"Invalid"}', headers: {} }];
    expect(evaluateLeaks(clean).verdict).toBe('BLOCKED');
    expect(evaluateLeaks([{ ...clean[0], body: 'MongoServerError: x' }]).verdict).toBe('VULNERABLE');
    expect(evaluateLeaks([{ ...clean[0], headers: { 'x-powered-by': 'Express' } }]).verdict).toBe('VULNERABLE');
    expect(evaluateLeaks([{ ...clean[0], status: 500 }]).verdict).toBe('VULNERABLE');
  });
});

describe('audit trail verification (applyRefVerification)', () => {
  const base: AttackResult = {
    ...({ id: 'AT-INJ-01', name: 'x', suite: 'injection', owasp: 'A03', severity: 'critical', mode: 'api', layer: 'l', payload: 'p', expected: 'e', actual: 'a', durationMs: 1 } as const),
    verdict: 'BLOCKED',
    notes: [],
    evidence: { refs: ['EVT-8F3K2A9Q'] },
  };
  it('found in the feed keeps BLOCKED and records the proof', () => {
    const r = applyRefVerification(base, true);
    expect(r.verdict).toBe('BLOCKED');
    expect(r.evidence.refVerified).toBe(true);
  });
  it('missing from the feed downgrades BLOCKED to MITIGATED (audit gap)', () => {
    const r = applyRefVerification(base, false);
    expect(r.verdict).toBe('MITIGATED');
    expect(r.notes.join(' ')).toMatch(/audit trail/);
  });
  it('unverifiable (no admin evidence) changes nothing', () => {
    const r = applyRefVerification(base, null);
    expect(r.verdict).toBe('BLOCKED');
    expect(r.evidence.refVerified).toBeNull();
  });
  it('never upgrades or touches other verdicts', () => {
    expect(applyRefVerification({ ...base, verdict: 'VULNERABLE' }, false).verdict).toBe('VULNERABLE');
    expect(applyRefVerification({ ...base, verdict: 'MITIGATED' }, true).verdict).toBe('MITIGATED');
  });
});

describe('summariseStatuses', () => {
  it('run-length encodes', () => {
    expect(summariseStatuses([401, 401, 401, 429, 429])).toBe('401 x3, 429 x2');
    expect(summariseStatuses([200])).toBe('200');
    expect(summariseStatuses([])).toBe('');
  });
});

describe('catalogue definitions drive the verdict', () => {
  it('AT-INJ-01 treats 403 and 400 as blocked and 401 as soft', () => {
    const def = getDef('AT-INJ-01');
    expect(evaluateBlocked(def, probe({ status: 403 }), {}).verdict).toBe('BLOCKED');
    expect(evaluateBlocked(def, probe({ status: 400 }), {}).verdict).toBe('BLOCKED');
    expect(evaluateBlocked(def, probe({ status: 401 }), {}).verdict).toBe('MITIGATED');
    expect(evaluateBlocked(def, probe({ status: 200 }), {}).verdict).toBe('VULNERABLE');
  });
  it('AT-ABU-01 style attacks (413) use the size cap statuses', () => {
    const def = getDef('AT-ABU-01');
    expect(evaluateBlocked(def, probe({ status: 413 }), { ignoreSession: true }).verdict).toBe('BLOCKED');
  });
});

describe('API header audit and false-positive protection', () => {
  it('API responses only need the transport-level headers (no CSP/framing requirement on JSON)', () => {
    expect(evaluateHeaders({ 'x-content-type-options': 'nosniff' }, { https: false, api: true }).verdict).toBe('MITIGATED'); // HSTS relaxation on http
    expect(evaluateHeaders({ 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=63072000' }, { https: true, api: true }).verdict).toBe('BLOCKED');
    expect(evaluateHeaders({ 'x-powered-by': 'Next.js', 'x-content-type-options': 'nosniff' }, { https: false, api: true }).verdict).toBe('VULNERABLE');
    expect(evaluateHeaders({}, { https: false, api: true }).verdict).toBe('VULNERABLE');
  });

  it("does not mistake Next's own asset URLs or a normal 404 page for a leaked server path", () => {
    const next404 = '<!DOCTYPE html><html><head><script src="/_next/static/chunks/app/_not-found/page-4f2c1a.js" async></script><link rel="preload" href="/_next/static/chunks/app/layout.js"></head><body><h1>404</h1><h2>This page could not be found.</h2></body></html>';
    expect(findLeaks(next404)).toEqual([]);
    expect(findLeaks('{"success":false,"message":"Not found"}')).toEqual([]);
  });

  it('still finds real server paths', () => {
    expect(findLeaks('Error: ENOENT: no such file or directory, open "/var/task/.next/server/app/page.js"')).toContain('a server file path');
    expect(findLeaks('at /home/deploy/app/src/lib/db.ts:12')).toContain('a server file path');
  });
});
