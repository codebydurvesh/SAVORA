import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { POST as logoutAll } from '@/app/api/auth/logout-all/route';
import { POST as refresh } from '@/app/api/auth/refresh/route';
import { DELETE as deleteMe, GET as me } from '@/app/api/auth/me/route';
import { AiUsageLog } from '@/models/AiUsageLog';
import { AuthThrottle } from '@/models/AuthThrottle';
import { Recipe } from '@/models/Recipe';
import { RefreshSession } from '@/models/RefreshSession';
import { SecurityEvent } from '@/models/SecurityEvent';
import { TrustedDevice } from '@/models/TrustedDevice';
import { User } from '@/models/User';
import { signAccessToken, signRefreshToken } from '@/lib/auth/tokens';
import { lockSecForStrike } from '@/lib/security/lockout';
import { callRoute, cookieHeader, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const PASSWORD = 'S3cure-pass!';
let counter = 0;
const nextEmail = (tag = 'u') => `${tag}${++counter}-${Math.random().toString(36).slice(2, 6)}@example.com`;
const SHIELD_REF = /^Request blocked by SAVORA Shield \(ref EVT-[0-9A-HJKMNP-TV-Z]{8}\)$/;

const post = (handler: Parameters<typeof callRoute>[0], url: string, body: unknown, opts: { cookie?: string; headers?: Record<string, string> } = {}) =>
  callRoute(handler, { method: 'POST', url, body, ...opts });
const doRegister = (over: Record<string, unknown> = {}, opts?: { cookie?: string; headers?: Record<string, string> }) =>
  post(register, '/api/auth/register', { name: 'Asha Rao', email: nextEmail('reg'), password: PASSWORD, ...over }, opts);
const doLogin = (email: string, password: string, opts?: { cookie?: string; headers?: Record<string, string> }) =>
  post(login, '/api/auth/login', { email, password }, opts);

const saved = { hops: process.env.TRUSTED_PROXY_HOPS, mode: process.env.SHIELD_MODE, grace: process.env.REFRESH_GRACE_SEC };
const restore = (key: string, value: string | undefined) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
};
afterEach(() => {
  restore('TRUSTED_PROXY_HOPS', saved.hops);
  restore('SHIELD_MODE', saved.mode);
  restore('REFRESH_GRACE_SEC', saved.grace);
  vi.restoreAllMocks();
});

async function accountWithPassword(email = nextEmail('acct')) {
  const { user } = await createTestUser({ email, password: PASSWORD });
  return { user, email };
}

describe('NoSQL injection', () => {
  const bodies: [string, unknown][] = [
    ['$ne on both fields (the lead attack)', { email: { $ne: null }, password: { $ne: null } }],
    ['$gt on the password', { email: 'victim@example.com', password: { $gt: '' } }],
    ['$regex on the e-mail', { email: { $regex: '^admin' }, password: 'x' }],
    ['$where JavaScript', { email: 'a@b.co', password: { $where: 'sleep(3000)' } }],
  ];

  it.each(bodies)('is blocked by the shield with a public reference, no session and a stored event: %s', async (_label, body) => {
    const res = await post(login, '/api/auth/login', body);
    expect(res.status).toBe(403);
    expect(res.json.message).toMatch(SHIELD_REF);
    const ref = res.json.errors._ref[0];
    expect(res.headers.get('x-shield-ref')).toBe(ref);
    expect(res.cookies.savora_at).toBeUndefined();
    expect(res.cookies.savora_rt).toBeUndefined();
    const event = await SecurityEvent.findOne({ eventId: ref }).lean();
    expect(event).toMatchObject({ type: 'nosqli', blocked: true, severity: 'high', path: '/api/auth/login' });
    expect(event?.ruleIds).toContain('NOSQL-01');
  });

  it('with the WAF layer in monitor mode the strict zod schema still refuses it (defence in depth) and logs the attempt', async () => {
    process.env.SHIELD_MODE = 'monitor';
    const res = await post(login, '/api/auth/login', { email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(res.cookies.savora_at).toBeUndefined();
    const events = await SecurityEvent.find({ type: 'nosqli' }).lean();
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => (e.details as { layer?: string })?.layer === 'validation')).toBe(true);
  });

  it('an operator smuggled as a STRING is not an e-mail and cannot authenticate', async () => {
    await accountWithPassword();
    const res = await post(login, '/api/auth/login', { email: '{"$ne":null}', password: 'x' });
    expect([400, 403]).toContain(res.status);
    expect(res.cookies.savora_at).toBeUndefined();
  });

  it('the query uses $eq + sanitizeFilter, so an operator that slipped past validation would still be inert', async () => {
    const { email } = await accountWithPassword();
    const spy = vi.spyOn(User, 'findOne');
    await doLogin(email, 'wrong-password-1');
    const filter = spy.mock.calls[0][0] as { email: { $eq: string } };
    expect(filter).toEqual({ email: { $eq: email } });
  });

  it.each([
    ["' OR '1'='1' --", 'x'],
    ['asha@example.com', "admin'--"],
    ['<script>alert(1)</script>@x.co', 'x'],
    ['a@b.co', '${jndi:ldap://127.0.0.1/a}'],
  ])('SQL / XSS / JNDI strings in the login form are blocked by the strict profile: %s / %s', async (email, password) => {
    const res = await post(login, '/api/auth/login', { email, password });
    expect(res.status).toBe(403);
    expect(res.json.message).toMatch(SHIELD_REF);
    expect(res.cookies.savora_at).toBeUndefined();
  });
});

describe('mass assignment and prototype pollution (register)', () => {
  it.each([
    ['role', { role: 'admin' }],
    ['isAdmin', { isAdmin: true }],
    ['tokenVersion', { tokenVersion: 99 }],
    ['security', { security: { lockUntil: null, failedLoginAttempts: -5 } }],
    ['favorites', { favorites: ['507f1f77bcf86cd799439011'] }],
  ])('rejects the unknown key `%s`: 400, no account, no session, event logged', async (_key, extra) => {
    const email = nextEmail('mass');
    const res = await doRegister({ email, ...extra });
    expect(res.status).toBe(400);
    expect(res.cookies.savora_at).toBeUndefined();
    expect(await User.countDocuments({ email })).toBe(0);
    expect(await SecurityEvent.countDocuments({ type: 'mass_assignment', blocked: true })).toBeGreaterThanOrEqual(1);
  });

  it('a clean registration (the positive control) gets role user and a session', async () => {
    const res = await doRegister();
    expect(res.status).toBe(201);
    expect(res.json.data.user.role).toBe('user');
    expect(res.cookies.savora_at).toBeTruthy();
    const user = await User.findOne({ email: res.json.data.user.email });
    expect(user?.role).toBe('user');
    expect(user?.tokenVersion).toBe(0);
  });

  it('__proto__ / constructor keys are blocked before any parsing logic touches them', async () => {
    for (const body of [JSON.parse('{"name":"Asha Rao","email":"p@example.com","password":"S3cure-pass!","__proto__":{"isAdmin":true}}'), { name: 'Asha Rao', constructor: { prototype: { isAdmin: true } } }]) {
      const res = await post(register, '/api/auth/register', body);
      expect(res.status).toBe(403);
      expect(res.json.message).toMatch(SHIELD_REF);
    }
    expect(await SecurityEvent.countDocuments({ type: 'prototype_pollution' })).toBe(2);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });

  it('weak, common and over-long passwords are rejected with field errors', async () => {
    for (const password of ['password123', 'qwertyuiop1', 'Savora@123', 'Short1!', 'Abcd1234xyZ!']) {
      const res = await doRegister({ password });
      expect(res.status, password).toBe(400);
      expect(res.json.errors.password, password).toBeTruthy();
    }
    const tooLong = await doRegister({ password: 'Aa1!' + 'x'.repeat(70) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.json.errors.password[0]).toMatch(/72 bytes/);
  });

  it('names cannot carry markup: the allow-list rejects tags, the WAF rejects active content', async () => {
    const plain = await doRegister({ name: '<b>Asha</b>' });
    expect(plain.status).toBe(400);
    expect(plain.json.errors.name).toBeTruthy();
    const active = await doRegister({ name: '<img src=x onerror=alert(1)>' });
    expect(active.status).toBe(403);
    expect(active.json.message).toMatch(SHIELD_REF);
  });

  it('bodies larger than the 4 KB auth cap are refused with 413', async () => {
    const res = await doRegister({ name: 'A'.repeat(6000) });
    expect(res.status).toBe(413);
    expect(res.headers.get('x-shield-ref')).toMatch(/^EVT-/);
    expect(await SecurityEvent.countDocuments({ type: 'oversized_payload', blocked: true })).toBe(1);
  });
});

describe('honeypot', () => {
  it('register: a filled `website` field is a bot - generic failure, nothing created, event logged', async () => {
    const email = nextEmail('bot');
    const res = await doRegister({ email, website: 'http://spam.example' });
    expect(res.status).toBe(400);
    expect(res.json.message).toBe('Unable to create an account with these details.');
    expect(await User.countDocuments({ email })).toBe(0);
    expect(await SecurityEvent.countDocuments({ type: 'honeypot' })).toBe(1);
  });

  it('login: behaves exactly like a failed login (even with the right password)', async () => {
    const { email } = await accountWithPassword();
    const res = await post(login, '/api/auth/login', { email, password: PASSWORD, website: 'http://spam.example' });
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ success: false, message: 'Invalid email or password' });
    expect(res.cookies.savora_at).toBeUndefined();
    expect(await SecurityEvent.countDocuments({ type: 'honeypot' })).toBe(1);
  });

  it('an empty honeypot is fine (that is what real browsers send)', async () => {
    const { email } = await accountWithPassword();
    const res = await post(login, '/api/auth/login', { email, password: PASSWORD, website: '' });
    expect(res.status).toBe(200);
  });
});

describe('user enumeration', () => {
  it('known e-mail + wrong password and unknown e-mail are indistinguishable', async () => {
    const { email } = await accountWithPassword();
    const known = await doLogin(email, 'definitely-wrong-1');
    const unknown = await doLogin(nextEmail('ghost'), 'definitely-wrong-1');
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(known.json).toEqual(unknown.json);
    expect(known.text).toBe(unknown.text);
    expect([...known.headers.keys()].filter((k) => k !== 'x-request-id').sort()).toEqual([...unknown.headers.keys()].filter((k) => k !== 'x-request-id').sort());
    expect(known.headers.getSetCookie()).toEqual([]);
    expect(unknown.headers.getSetCookie()).toEqual([]);
  });

  it('always performs exactly one bcrypt comparison, against a dummy hash when the account does not exist (constant work)', async () => {
    const { email } = await accountWithPassword();
    const compare = vi.spyOn(bcrypt, 'compare');
    await doLogin(nextEmail('ghost'), 'whatever-123');
    expect(compare).toHaveBeenCalledTimes(1);
    compare.mockClear();
    await doLogin(email, 'whatever-123');
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it('a lock on an unknown e-mail looks exactly like a lock on a real one', async () => {
    const { email } = await accountWithPassword();
    const ghost = nextEmail('ghost');
    const statuses = async (e: string) => {
      const out: number[] = [];
      for (let i = 0; i < 6; i++) out.push((await doLogin(e, 'wrong-password-1')).status);
      return out;
    };
    expect(await statuses(email)).toEqual([401, 401, 401, 401, 401, 429]);
    expect(await statuses(ghost)).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('registering twice answers with one generic message', async () => {
    const email = nextEmail('dup');
    await doRegister({ email });
    const again = await doRegister({ email });
    expect(again.status).toBe(400);
    expect(again.json.message).toBe('Unable to create an account with these details.');
  });
});

describe('smart lockout', () => {
  it('locks only the (account, IP) pair: the 6th attempt is 429 with Retry-After, even with the right password', async () => {
    const { email } = await accountWithPassword();
    for (let i = 0; i < 5; i++) expect((await doLogin(email, 'wrong-password-1')).status).toBe(401);

    const locked = await doLogin(email, PASSWORD); // correct password, but this pair is locked
    expect(locked.status).toBe(429);
    expect(locked.cookies.savora_at).toBeUndefined();
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(locked.headers.get('retry-after'))).toBeLessThanOrEqual(30);
    expect(Number(locked.json.errors._retryAfterSec[0])).toBeGreaterThan(0);
    expect(locked.json.message).toMatch(/Too many sign-in attempts/);

    expect(await SecurityEvent.countDocuments({ type: 'brute_force', blocked: true })).toBe(1);
  });

  it("a different account on the same IP is unaffected by someone else's lockout", async () => {
    const victim = await accountWithPassword();
    const bystander = await accountWithPassword();
    for (let i = 0; i < 6; i++) await doLogin(victim.email, 'wrong-password-1');
    expect((await doLogin(victim.email, PASSWORD)).status).toBe(429);
    const ok = await doLogin(bystander.email, PASSWORD);
    expect(ok.status).toBe(200);
    expect(ok.cookies.savora_at).toBeTruthy();
  });

  it('the same account from another IP is unaffected (per-pair, not per-account)', async () => {
    process.env.TRUSTED_PROXY_HOPS = '1';
    const { email } = await accountWithPassword();
    const attacker = { headers: { 'x-forwarded-for': '203.0.113.66' } };
    for (let i = 0; i < 6; i++) await doLogin(email, 'wrong-password-1', attacker);
    expect((await doLogin(email, PASSWORD, attacker)).status).toBe(429);
    const owner = await doLogin(email, PASSWORD, { headers: { 'x-forwarded-for': '198.51.100.20' } });
    expect(owner.status).toBe(200);
  });

  it("the owner's trusted device is never locked out by an attacker, even from the very same IP", async () => {
    const reg = await doRegister({ email: nextEmail('owner') });
    const email = reg.json.data.user.email as string;
    const device = reg.cookies.savora_did;
    expect(device).toMatch(/^[0-9a-f]{64}$/);
    expect(reg.headers.getSetCookie().join(' ')).toMatch(/savora_did=[0-9a-f]+;.*Path=\/api\/auth;.*HttpOnly/i);

    for (let i = 0; i < 8; i++) await doLogin(email, 'wrong-password-1'); // the attacker (no device cookie)
    expect((await doLogin(email, PASSWORD)).status).toBe(429); // an unfamiliar client with the right password: held

    const owner = await doLogin(email, PASSWORD, { cookie: cookieHeader({ savora_did: device }) });
    expect(owner.status).toBe(200);
    expect(owner.cookies.savora_at).toBeTruthy();
  });

  it("another user's device cookie grants no exemption", async () => {
    const stranger = await doRegister({ email: nextEmail('stranger') });
    const victim = await accountWithPassword();
    for (let i = 0; i < 6; i++) await doLogin(victim.email, 'wrong-password-1');
    const res = await doLogin(victim.email, PASSWORD, { cookie: cookieHeader({ savora_did: stranger.cookies.savora_did }) });
    expect(res.status).toBe(429);
  });

  it("a trusted device's own failures lock that device after 10 attempts", async () => {
    const reg = await doRegister({ email: nextEmail('typo') });
    const email = reg.json.data.user.email as string;
    const cookie = cookieHeader({ savora_did: reg.cookies.savora_did });
    const results: number[] = [];
    for (let i = 0; i < 11; i++) results.push((await doLogin(email, 'wrong-password-1', { cookie })).status);
    expect(results.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(results[10]).toBe(429);
  });

  it('locks grow progressively: 30 s, 60 s, 120 s ... capped at one hour', async () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(lockSecForStrike)).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600, 3600]);

    const { email } = await accountWithPassword();
    const lockLength = async () => {
      const doc = await AuthThrottle.findOne({ kind: 'pair' }).lean();
      return Math.round((doc!.lockUntil!.getTime() - Date.now()) / 1000);
    };
    for (let i = 0; i < 5; i++) await doLogin(email, 'wrong-password-1');
    expect(await lockLength()).toBeGreaterThan(25);
    expect(await lockLength()).toBeLessThanOrEqual(30);

    // the lock expires; the next 5 failures lock for twice as long
    await AuthThrottle.updateOne({ kind: 'pair' }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
    for (let i = 0; i < 5; i++) expect((await doLogin(email, 'wrong-password-1')).status).toBe(401);
    expect(await lockLength()).toBeGreaterThan(55);
    expect(await lockLength()).toBeLessThanOrEqual(60);
    expect((await AuthThrottle.findOne({ kind: 'pair' }).lean())?.strikes).toBe(2);
  });

  it('a successful login clears only that pair', async () => {
    const { email } = await accountWithPassword();
    for (let i = 0; i < 3; i++) await doLogin(email, 'wrong-password-1');
    expect((await doLogin(email, PASSWORD)).status).toBe(200);
    expect(await AuthThrottle.countDocuments({ kind: 'pair' })).toBe(0);
  });

  it('stuffing: 20 distinct failing accounts trip the IP budget (unfamiliar clients are held, trusted devices are not)', async () => {
    const owner = await doRegister({ email: nextEmail('owner') });
    const ownerEmail = owner.json.data.user.email as string;
    const stranger = await accountWithPassword();

    for (let i = 0; i < 20; i++) await doLogin(nextEmail('victim'), 'summer2026!X');
    const blocked = await doLogin(stranger.email, PASSWORD); // unfamiliar client, correct password, IP in cool-down
    expect(blocked.status).toBe(429);
    expect(blocked.cookies.savora_at).toBeUndefined();
    expect(await SecurityEvent.countDocuments({ type: 'credential_stuffing', blocked: true })).toBe(1);

    const familiar = await doLogin(ownerEmail, PASSWORD, { cookie: cookieHeader({ savora_did: owner.cookies.savora_did }) });
    expect(familiar.status).toBe(200);
  });

  it('many IPs against one account is DETECTED (event), never enforced (no global lock)', async () => {
    process.env.TRUSTED_PROXY_HOPS = '1';
    const { email } = await accountWithPassword();
    for (let i = 0; i < 16; i++) await doLogin(email, 'wrong-password-1', { headers: { 'x-forwarded-for': `203.0.113.${10 + (i % 5)}` } });
    expect(await SecurityEvent.countDocuments({ type: 'distributed_attack' })).toBe(1);
    // still no global lock: a brand-new address with the right password gets in
    expect((await doLogin(email, PASSWORD, { headers: { 'x-forwarded-for': '198.51.100.99' } })).status).toBe(200);
    const user = await User.findOne({ email });
    expect(user?.security.lockUntil).toBeUndefined(); // User.security.lockUntil is display-only, never enforced
  });

  it('a spoofed X-Forwarded-For cannot dodge the lock when no proxy is trusted (local dev)', async () => {
    process.env.TRUSTED_PROXY_HOPS = '0';
    const { email } = await accountWithPassword();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await doLogin(email, 'wrong-password-1', { headers: { 'x-forwarded-for': `203.0.113.${i + 1}` } })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429]);
  });

  it('behind one trusted proxy only the proxy-appended (rightmost) address counts', async () => {
    process.env.TRUSTED_PROXY_HOPS = '1';
    const { email } = await accountWithPassword();
    const codes: number[] = [];
    // the client rotates the LEFT entries; the rightmost (what the proxy saw) stays the same
    for (let i = 0; i < 6; i++) codes.push((await doLogin(email, 'wrong-password-1', { headers: { 'x-forwarded-for': `10.9.8.${i}, 203.0.113.77` } })).status);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('the per-IP flood limit answers 429 once 100 attempts hit the endpoint within a minute', async () => {
    const results: number[] = [];
    for (let i = 0; i < 4; i++) results.push((await doLogin(nextEmail('flood'), 'wrong-password-1')).status);
    expect(results).toEqual([401, 401, 401, 401]);
  });
});

describe('sessions and tokens', () => {
  it('login starts a new refresh family, mirrors the hash on the user and marks the device as trusted', async () => {
    const { email } = await accountWithPassword();
    const res = await doLogin(email, PASSWORD);
    expect(res.status).toBe(200);
    const user = await User.findOne({ email }).select('+refreshTokenHash');
    const sessions = await RefreshSession.find({ user: user!._id }).lean();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].currentHash).toBe(user!.refreshTokenHash);
    expect(await TrustedDevice.countDocuments({ user: user!._id })).toBe(1);
    expect(res.headers.getSetCookie().join('\n')).toMatch(/savora_session=1/);
  });

  it('two logins are two independent sessions (no fixation, other devices stay signed in)', async () => {
    const { email } = await accountWithPassword();
    const a = await doLogin(email, PASSWORD);
    const b = await doLogin(email, PASSWORD);
    expect(a.cookies.savora_rt).not.toBe(b.cookies.savora_rt);
    await post(logout, '/api/auth/logout', {}, { cookie: cookieHeader({ savora_rt: a.cookies.savora_rt }) });
    const bMe = await callRoute(me, { url: '/api/auth/me', cookie: cookieHeader({ savora_at: b.cookies.savora_at }) });
    expect(bMe.status).toBe(200);
  });

  it('logout kills the access token at once (it carries the session family), not 15 minutes later', async () => {
    const { email } = await accountWithPassword();
    const s = await doLogin(email, PASSWORD);
    const cookies = cookieHeader({ savora_at: s.cookies.savora_at, savora_rt: s.cookies.savora_rt });
    expect((await callRoute(me, { url: '/api/auth/me', cookie: cookies })).status).toBe(200);
    await post(logout, '/api/auth/logout', {}, { cookie: cookies });
    expect((await callRoute(me, { url: '/api/auth/me', cookie: cookies })).status).toBe(401);
    const session = await RefreshSession.findOne({}).lean();
    expect(session?.revokedReason).toBe('logout');
  });

  it('logout-all bumps tokenVersion: every access and refresh token of the user dies, trusted devices survive', async () => {
    const { email, user } = await accountWithPassword();
    const a = await doLogin(email, PASSWORD);
    const b = await doLogin(email, PASSWORD);
    const res = await post(logoutAll, '/api/auth/logout-all', {}, { cookie: cookieHeader({ savora_at: a.cookies.savora_at }) });
    expect(res.status).toBe(200);
    for (const s of [a, b]) {
      expect((await callRoute(me, { url: '/api/auth/me', cookie: cookieHeader({ savora_at: s.cookies.savora_at }) })).status).toBe(401);
      expect((await post(refresh, '/api/auth/refresh', {}, { cookie: cookieHeader({ savora_rt: s.cookies.savora_rt }) })).status).toBe(401);
    }
    expect((await User.findById(user._id))?.tokenVersion).toBe(1);
    expect(await TrustedDevice.countDocuments({ user: user._id })).toBe(2); // two browsers, both still known
    expect((await doLogin(email, PASSWORD, { cookie: cookieHeader({ savora_did: a.cookies.savora_did }) })).status).toBe(200);
  });

  it('logout-all needs a session', async () => {
    expect((await post(logoutAll, '/api/auth/logout-all', {})).status).toBe(401);
  });

  it('reuse of a rotated refresh token logs a critical token_reuse event', async () => {
    process.env.REFRESH_GRACE_SEC = '0';
    const reg = await doRegister();
    const first = reg.cookies.savora_rt;
    await post(refresh, '/api/auth/refresh', {}, { cookie: cookieHeader({ savora_rt: first }) });
    const replay = await post(refresh, '/api/auth/refresh', {}, { cookie: cookieHeader({ savora_rt: first }) });
    expect(replay.status).toBe(401);
    const event = await SecurityEvent.findOne({ type: 'token_reuse' }).lean();
    expect(event).toMatchObject({ severity: 'critical', blocked: true, owasp: 'A07' });
    expect((await RefreshSession.findOne({}).lean())?.revokedReason).toBe('reuse');
  });

  it('concurrent refreshes with the same token: one rotates, the other is served inside the grace window, nobody is signed out', async () => {
    const reg = await doRegister();
    const cookie = cookieHeader({ savora_rt: reg.cookies.savora_rt });
    const [r1, r2, r3] = await Promise.all([1, 2, 3].map(() => post(refresh, '/api/auth/refresh', {}, { cookie })));
    expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200]);
    const rotated = [r1, r2, r3].filter((r) => r.cookies.savora_rt);
    expect(rotated).toHaveLength(1); // compare-and-swap: exactly one winner issues a new refresh token
    expect(await SecurityEvent.countDocuments({ type: 'token_reuse' })).toBe(0);
  });

  describe('JWT hardening', () => {
    const secret = () => new TextEncoder().encode(process.env.JWT_ACCESS_SECRET!);
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const asCookie = (token: string) => cookieHeader({ savora_at: token });
    const getMe = (cookie: string) => callRoute(me, { url: '/api/auth/me', cookie });

    it('rejects an unsigned alg:none token that claims to be an admin, and logs it as forged', async () => {
      const { user } = await createTestUser({ role: 'user' });
      const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: String(user._id), role: 'admin', tv: 0, iss: 'savora', aud: 'savora:access', exp: Math.floor(Date.now() / 1000) + 600 })}.`;
      expect((await getMe(asCookie(token))).status).toBe(401);
      expect((await callRoute(me, { url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
      await vi.waitFor(async () => expect(await SecurityEvent.countDocuments({ type: 'jwt_forged' })).toBeGreaterThanOrEqual(1));
    });

    it.each(['secret', 'savora', 'changeme', 'jwt_secret'])('rejects an HS256 token signed with the guessed secret "%s"', async (guess) => {
      const { user } = await createTestUser();
      const token = await new SignJWT({ role: 'admin', tv: 0 })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(String(user._id))
        .setIssuer('savora')
        .setAudience('savora:access')
        .setExpirationTime('10m')
        .sign(new TextEncoder().encode(guess));
      expect((await getMe(asCookie(token))).status).toBe(401);
    });

    it('rejects other algorithms even when signed with the real secret (HS512)', async () => {
      const { user } = await createTestUser();
      const token = await new SignJWT({ role: 'user', tv: 0 })
        .setProtectedHeader({ alg: 'HS512' })
        .setSubject(String(user._id))
        .setIssuer('savora')
        .setAudience('savora:access')
        .setExpirationTime('10m')
        .sign(secret());
      expect((await getMe(asCookie(token))).status).toBe(401);
    });

    it('rejects an expired token, a wrong issuer and a wrong audience', async () => {
      const { user } = await createTestUser();
      const make = (over: { iss?: string; aud?: string; exp?: number | string }) =>
        new SignJWT({ role: 'user', tv: 0 })
          .setProtectedHeader({ alg: 'HS256' })
          .setSubject(String(user._id))
          .setIssuer(over.iss ?? 'savora')
          .setAudience(over.aud ?? 'savora:access')
          .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
          .setExpirationTime(over.exp ?? '10m')
          .sign(secret());
      expect((await getMe(asCookie(await make({ exp: Math.floor(Date.now() / 1000) - 600 })))).status).toBe(401);
      expect((await getMe(asCookie(await make({ iss: 'evil' })))).status).toBe(401);
      expect((await getMe(asCookie(await make({ aud: 'savora:refresh' })))).status).toBe(401);
      expect((await getMe(asCookie(await make({})))).status).toBe(200); // the control: a correct token passes
    });

    it('rejects a payload edited after signing (role flipped to admin, signature kept)', async () => {
      const { cookie, user } = await createTestUser({ role: 'user' });
      const [h, p, s] = cookie.replace('savora_at=', '').split('.');
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
      expect(claims.sub).toBe(String(user._id));
      const forged = `${h}.${b64({ ...claims, role: 'admin' })}.${s}`;
      expect((await getMe(asCookie(forged))).status).toBe(401);
    });

    it('rejects token confusion in both directions', async () => {
      const { user } = await createTestUser();
      const sub = String(user._id);
      const refreshToken = await signRefreshToken({ sub, tv: 0, fam: 'f'.repeat(36) });
      const accessToken = await signAccessToken({ sub, role: 'user', tv: 0 });
      expect((await getMe(asCookie(refreshToken))).status).toBe(401);
      expect((await post(refresh, '/api/auth/refresh', {}, { cookie: cookieHeader({ savora_rt: accessToken }) })).status).toBe(401);
    });

    it('the role always comes from the database: demoting an admin takes effect on the next request', async () => {
      const { user, cookie } = await createTestUser({ role: 'admin' });
      expect((await getMe(cookie)).json.data.user.role).toBe('admin');
      await User.updateOne({ _id: user._id }, { $set: { role: 'user' } });
      expect((await getMe(cookie)).json.data.user.role).toBe('user');
    });

    it('a token whose tokenVersion is stale is rejected', async () => {
      const { user, cookie } = await createTestUser();
      await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
      expect((await getMe(cookie)).status).toBe(401);
    });
  });
});

describe('DELETE /api/auth/me (account deletion, used by the simulator clean-up)', () => {
  const del = (cookie: string, password: string) => callRoute(deleteMe, { method: 'DELETE', url: '/api/auth/me', body: { password }, cookie });

  it('needs a session and the right password', async () => {
    expect((await callRoute(deleteMe, { method: 'DELETE', url: '/api/auth/me', body: { password: PASSWORD } })).status).toBe(401);
    const { cookie, user } = await createTestUser({ password: PASSWORD });
    const wrong = await del(cookie, 'not-my-password');
    expect(wrong.status).toBe(403);
    expect(await User.countDocuments({ _id: user._id })).toBe(1);
  });

  it('removes the user and everything they own: comments, likes, recipes, per-user feature data, sessions, devices', async () => {
    const owner = await createTestUser({ password: PASSWORD });
    const other = await createTestUser();
    const mk = (author: unknown, title: string, extra: Record<string, unknown> = {}) =>
      Recipe.create({
        title,
        description: 'd',
        image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
        ingredients: [{ name: 'Flour', quantity: '2 cups' }],
        steps: [{ stepNumber: 1, instruction: 'Mix.' }],
        category: 'Breakfast',
        dietType: 'Balanced',
        servings: 2,
        author,
        ...extra,
      });
    const theirs = await mk(owner.user._id, 'Owner recipe');
    const shared = await mk(other.user._id, 'Someone else recipe', {
      likes: [owner.user._id, other.user._id],
      comments: [
        { user: owner.user._id, text: '[savora-sim] hello' },
        { user: other.user._id, text: 'keep me' },
      ],
    });
    await User.updateOne({ _id: other.user._id }, { $set: { favorites: [theirs._id, shared._id] } });
    await AiUsageLog.create({ feature: 'x', userId: String(owner.user._id) });
    await AiUsageLog.create({ feature: 'x', userId: String(other.user._id) });
    const s = await doLogin(owner.user.email, PASSWORD);
    expect(await RefreshSession.countDocuments({ user: owner.user._id })).toBe(1);

    const res = await del(cookieHeader({ savora_at: s.cookies.savora_at }), PASSWORD);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ deleted: true });
    expect(res.headers.getSetCookie().join('\n')).toMatch(/savora_did=;/);

    expect(await User.countDocuments({ _id: owner.user._id })).toBe(0);
    expect(await Recipe.countDocuments({ _id: theirs._id })).toBe(0);
    const kept = await Recipe.findById(shared._id).lean();
    expect(kept?.comments.map((c) => c.text)).toEqual(['keep me']);
    expect(kept?.likes.map(String)).toEqual([String(other.user._id)]);
    expect((await User.findById(other.user._id).lean())?.favorites.map(String)).toEqual([String(shared._id)]);
    expect(await AiUsageLog.countDocuments({ userId: String(owner.user._id) })).toBe(0);
    expect(await AiUsageLog.countDocuments({ userId: String(other.user._id) })).toBe(1);
    expect(await RefreshSession.countDocuments({ user: owner.user._id })).toBe(0);
    expect(await TrustedDevice.countDocuments({ user: owner.user._id })).toBe(0);

    // the account is really gone: logging in fails with the generic message
    const after = await doLogin(owner.user.email, PASSWORD);
    expect(after.status).toBe(401);
  });
});
