import { describe, expect, it } from 'vitest';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { POST as refresh } from '@/app/api/auth/refresh/route';
import { GET as me } from '@/app/api/auth/me/route';
import { User } from '@/models/User';
import { sha256Hex } from '@/lib/auth';
import { callRoute, cookieHeader, createTestUser, setupTestDB } from '../helpers';

setupTestDB();

const creds = { name: 'Asha Rao', email: 'asha@example.com', password: 'S3cure-pass!' };

async function registerAsha() {
  return callRoute(register, { method: 'POST', url: '/api/auth/register', body: creds });
}

describe('POST /api/auth/register', () => {
  it('creates the user, sets httpOnly cookies and never returns secrets', async () => {
    const res = await registerAsha();

    expect(res.status).toBe(201);
    expect(res.json.success).toBe(true);
    expect(res.json.data.user).toMatchObject({
      name: 'Asha Rao',
      email: 'asha@example.com',
      role: 'user',
      favorites: [],
    });
    expect(res.json.data.user.profile).toMatchObject({ dietType: 'none', healthGoal: 'maintain', householdSize: 1 });
    expect(res.text).not.toMatch(/password|refreshTokenHash|accessToken/i);

    expect(res.cookies.savora_at).toBeTruthy();
    expect(res.cookies.savora_rt).toBeTruthy();
    const setCookie = res.headers.getSetCookie().join('\n');
    expect(setCookie).toMatch(/savora_at=[^;]+;.*HttpOnly/i);
    expect(setCookie).toMatch(/savora_rt=[^;]+;.*HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=strict/i);

    const stored = await User.findOne({ email: creds.email }).select('+password +refreshTokenHash');
    expect(stored?.password).not.toBe(creds.password); // hashed
    expect(stored?.refreshTokenHash).toBe(sha256Hex(res.cookies.savora_rt)); // only the hash is stored
  });

  it('rejects a duplicate email with a generic message', async () => {
    await registerAsha();
    const res = await registerAsha();
    expect(res.status).toBe(400);
    expect(res.json.success).toBe(false);
    expect(res.json.message).toBe('Unable to create an account with these details.');
    expect(res.text).not.toMatch(/already exists|taken/i);
  });

  it.each([
    ['short password', { ...creds, password: 'short' }, 'password'],
    ['bad email', { ...creds, email: 'not-an-email' }, 'email'],
    ['short name', { ...creds, name: 'A' }, 'name'],
    ['missing fields', {}, 'email'],
  ])('validates input: %s', async (_label, body, field) => {
    const res = await callRoute(register, { method: 'POST', url: '/api/auth/register', body });
    expect(res.status).toBe(400);
    expect(res.json.success).toBe(false);
    expect(res.json.errors[field]).toBeTruthy();
    expect(await User.countDocuments()).toBe(0);
  });

  it('rejects a non-JSON body', async () => {
    const res = await callRoute(register, {
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(400);
  });

  it('does not let NoSQL operators through the email field (blocked by SAVORA Shield, nothing created)', async () => {
    const res = await callRoute(register, {
      method: 'POST',
      url: '/api/auth/register',
      body: { ...creds, email: { $ne: null } },
    });
    expect(res.status).toBe(403);
    expect(res.json.message).toMatch(/Request blocked by SAVORA Shield \(ref EVT-[0-9A-Z]{8}\)/);
    expect(res.headers.get('x-shield-ref')).toMatch(/^EVT-/);
    expect(await User.countDocuments()).toBe(0);
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with valid credentials and sets cookies', async () => {
    await registerAsha();
    const res = await callRoute(login, {
      method: 'POST',
      url: '/api/auth/login',
      body: { email: creds.email, password: creds.password }, // the login schema is strict: no extra keys
    });
    expect(res.status).toBe(200);
    expect(res.json.data.user.email).toBe(creds.email);
    expect(res.cookies.savora_at).toBeTruthy();
    expect(res.cookies.savora_rt).toBeTruthy();

    const user = await User.findOne({ email: creds.email });
    expect(user?.security.failedLoginAttempts).toBe(0);
    expect(user?.security.lastLoginAt).toBeInstanceOf(Date);
  });

  it('returns the same generic error for a wrong password and an unknown user', async () => {
    await registerAsha();
    const wrongPassword = await callRoute(login, {
      method: 'POST',
      url: '/api/auth/login',
      body: { email: creds.email, password: 'wrong-password' },
    });
    const unknownUser = await callRoute(login, {
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'nobody@example.com', password: 'whatever-123' },
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.json).toEqual(unknownUser.json);
    expect(wrongPassword.json.message).toBe('Invalid email or password');
    expect(wrongPassword.cookies.savora_at).toBeUndefined();

    const user = await User.findOne({ email: creds.email });
    expect(user?.security.failedLoginAttempts).toBe(1);
  });

  it('rejects NoSQL-injection style payloads (shield 403; the strict string schema would answer 400)', async () => {
    await registerAsha();
    const res = await callRoute(login, {
      method: 'POST',
      url: '/api/auth/login',
      body: { email: { $gt: '' }, password: { $gt: '' } },
    });
    expect(res.status).toBe(403);
    expect(res.cookies.savora_at).toBeUndefined();
  });

  it('validates required fields', async () => {
    const res = await callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: 'a@b.co' } });
    expect(res.status).toBe(400);
    expect(res.json.errors.password).toBeTruthy();
  });
});

describe('GET /api/auth/me', () => {
  it('returns the current user for a cookie', async () => {
    const { user, cookie } = await createTestUser({ name: 'Cookie Cook', role: 'admin' });
    const res = await callRoute(me, { url: '/api/auth/me', cookie });
    expect(res.status).toBe(200);
    expect(res.json.data.user).toMatchObject({ _id: String(user._id), name: 'Cookie Cook', role: 'admin' });
    expect(res.json.data.user.favorites).toEqual([]);
    expect(res.text).not.toMatch(/password/i);
  });

  it('also accepts a Bearer token', async () => {
    const { user, authHeader } = await createTestUser();
    const res = await callRoute(me, { url: '/api/auth/me', headers: { authorization: authHeader } });
    expect(res.status).toBe(200);
    expect(res.json.data.user._id).toBe(String(user._id));
  });

  it('401s without credentials and with a garbage token', async () => {
    expect((await callRoute(me, { url: '/api/auth/me' })).status).toBe(401);
    const bad = await callRoute(me, { url: '/api/auth/me', cookie: 'savora_at=not.a.jwt' });
    expect(bad.status).toBe(401);
    expect(bad.json).toMatchObject({ success: false });
  });

  it('401s when the token version no longer matches (sessions revoked)', async () => {
    const { user, cookie } = await createTestUser();
    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
    expect((await callRoute(me, { url: '/api/auth/me', cookie })).status).toBe(401);
  });
});

describe('POST /api/auth/refresh', () => {
  it('rotates the refresh token: every refresh issues a new one, a parallel request holding the old one is served without a new cookie', async () => {
    const reg = await registerAsha();
    const firstRt = reg.cookies.savora_rt;

    const r1 = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: firstRt }),
    });
    expect(r1.status).toBe(200);
    expect(r1.json.data.user.email).toBe(creds.email);
    expect(r1.cookies.savora_at).toBeTruthy();
    const secondRt = r1.cookies.savora_rt;
    expect(secondRt).toBeTruthy();
    expect(secondRt).not.toBe(firstRt);

    // Two tabs refreshing at once: the loser still presents the OLD token inside the grace window. It gets an access
    // token but NO new refresh cookie (the browser already holds the winner's), and nobody is signed out.
    const parallel = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: firstRt }),
    });
    expect(parallel.status).toBe(200);
    expect(parallel.cookies.savora_at).toBeTruthy();
    expect(parallel.cookies.savora_rt).toBeUndefined();

    // the new token still works
    const r2 = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: secondRt }),
    });
    expect(r2.status).toBe(200);
  });

  it('treats an old refresh token replayed after the grace window as theft: family revoked, every token dies', async () => {
    process.env.REFRESH_GRACE_SEC = '0';
    try {
      const reg = await registerAsha();
      const firstRt = reg.cookies.savora_rt;
      const r1 = await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh', cookie: cookieHeader({ savora_rt: firstRt }) });
      expect(r1.status).toBe(200);

      const replay = await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh', cookie: cookieHeader({ savora_rt: firstRt }) });
      expect(replay.status).toBe(401);
      expect(replay.headers.getSetCookie().join(' ')).toMatch(/Max-Age=0/i);

      // the legitimate new token is dead too (family revoked + tokenVersion bumped)
      const after = await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh', cookie: cookieHeader({ savora_rt: r1.cookies.savora_rt }) });
      expect(after.status).toBe(401);
      const meRes = await callRoute(me, { url: '/api/auth/me', cookie: cookieHeader({ savora_at: reg.cookies.savora_at }) });
      expect(meRes.status).toBe(401);
      const user = await User.findOne({ email: creds.email });
      expect(user?.tokenVersion).toBe(1);
    } finally {
      delete process.env.REFRESH_GRACE_SEC;
    }
  });

  it('a refreshed access token authenticates /me', async () => {
    const reg = await registerAsha();
    const r = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: reg.cookies.savora_rt }),
    });
    const res = await callRoute(me, { url: '/api/auth/me', cookie: cookieHeader({ savora_at: r.cookies.savora_at }) });
    expect(res.status).toBe(200);
  });

  it('401s without a cookie, with a garbage token, and with an access token used as a refresh token', async () => {
    expect((await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh' })).status).toBe(401);

    const garbage = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: 'savora_rt=garbage',
    });
    expect(garbage.status).toBe(401);

    const reg = await registerAsha();
    const confused = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: reg.cookies.savora_at }),
    });
    expect(confused.status).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the cookies and revokes the stored refresh token', async () => {
    const reg = await registerAsha();
    const rt = reg.cookies.savora_rt;

    const res = await callRoute(logout, {
      method: 'POST',
      url: '/api/auth/logout',
      cookie: cookieHeader({ savora_rt: rt, savora_at: reg.cookies.savora_at }),
    });
    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.cookies.savora_at).toBe('');
    expect(res.cookies.savora_rt).toBe('');
    expect(res.headers.getSetCookie().join('\n')).toMatch(/Max-Age=0/i);

    const stored = await User.findOne({ email: creds.email }).select('+refreshTokenHash');
    expect(stored?.refreshTokenHash).toBeUndefined();

    const after = await callRoute(refresh, {
      method: 'POST',
      url: '/api/auth/refresh',
      cookie: cookieHeader({ savora_rt: rt }),
    });
    expect(after.status).toBe(401);
  });

  it('succeeds even when not logged in', async () => {
    const res = await callRoute(logout, { method: 'POST', url: '/api/auth/logout' });
    expect(res.status).toBe(200);
  });
});
