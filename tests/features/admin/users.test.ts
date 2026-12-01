import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// deleting a user removes their recipes' Cloudinary pictures: never reach the real service from tests
vi.mock('@/lib/cloudinary', () => ({
  uploadImage: vi.fn(),
  deleteImage: vi.fn(async () => undefined),
}));

import { POST as login } from '@/app/api/auth/login/route';
import { POST as refresh } from '@/app/api/auth/refresh/route';
import { GET as me } from '@/app/api/auth/me/route';
import { GET as listUsers } from '@/app/api/admin/users/route';
import { DELETE as deleteUser, PATCH as patchUser } from '@/app/api/admin/users/[id]/route';
import { SYSTEM_USER_EMAIL } from '@/lib/constants';
import { deleteImage } from '@/lib/cloudinary';
import { Recipe } from '@/models/Recipe';
import { RefreshSession } from '@/models/RefreshSession';
import { SecurityEvent } from '@/models/SecurityEvent';
import { User } from '@/models/User';
import { callRoute, cookieHeader, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

beforeEach(() => {
  vi.mocked(deleteImage).mockClear();
});

const patch = (id: string, cookie: string | undefined, body: unknown) =>
  callRoute(patchUser, { method: 'PATCH', url: `/api/admin/users/${id}`, cookie, params: { id }, body });
const del = (id: string, cookie?: string) => callRoute(deleteUser, { method: 'DELETE', url: `/api/admin/users/${id}`, cookie, params: { id } });
const signIn = (email: string, password: string) => callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email, password } });

async function seedRecipe(author: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return Recipe.create({
    title: 'Sample Pancakes',
    description: 'Fluffy pancakes',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg', publicId: 'savora/recipes/sample' },
    ingredients: [{ name: 'Flour', quantity: '2 cups' }],
    steps: [{ stepNumber: 1, instruction: 'Mix.' }],
    category: 'Breakfast',
    author,
    ...overrides,
  });
}

describe('admin gate on every user route', () => {
  const id = String(new Types.ObjectId());
  const cases = [
    ['GET /api/admin/users', (cookie?: string) => callRoute(listUsers, { url: '/api/admin/users', cookie })],
    ['PATCH /api/admin/users/:id', (cookie?: string) => patch(id, cookie, { blocked: true })],
    ['DELETE /api/admin/users/:id', (cookie?: string) => del(id, cookie)],
  ] as const;

  it.each(cases)('%s: 401 without a session', async (_name, call) => {
    expect((await call()).status).toBe(401);
  });

  it.each(cases)('%s: 403 for a signed-in non-admin', async (_name, call) => {
    const { cookie } = await createTestUser();
    const res = await call(cookie);
    expect(res.status).toBe(403);
    expect(res.json.message).toBe('Admin access required');
  });

  it('a non-admin cannot block or delete anybody (nothing changes)', async () => {
    const { cookie } = await createTestUser();
    const { user: victim } = await createTestUser();
    expect((await patch(String(victim._id), cookie, { blocked: true })).status).toBe(403);
    expect((await del(String(victim._id), cookie)).status).toBe(403);
    const stored = await User.findById(victim._id).lean();
    expect(stored).toBeTruthy();
    expect(stored?.blocked).toBe(false);
  });
});

describe('GET /api/admin/users', () => {
  it('lists newest first with pagination, the contract shape and recipe counts', async () => {
    const { cookie } = await createTestUser({ role: 'admin', name: 'Root Admin' });
    const created = [];
    for (let i = 1; i <= 4; i++) created.push((await createTestUser({ name: `Cook ${i}` })).user);
    await seedRecipe(created[0]._id, { title: 'A' });
    await seedRecipe(created[0]._id, { title: 'B' });
    await seedRecipe(created[0]._id, { title: 'C' });

    const res = await callRoute(listUsers, { url: '/api/admin/users?limit=3&page=1', cookie });
    expect(res.status).toBe(200);
    const { items, pagination } = res.json.data;
    expect(pagination).toEqual({ page: 1, limit: 3, total: 5, pages: 2 });
    expect(items.map((u: { name: string }) => u.name)).toEqual(['Cook 4', 'Cook 3', 'Cook 2']);
    expect(Object.keys(items[0]).sort()).toEqual(
      ['blocked', 'blockedAt', 'createdAt', 'email', 'id', 'lastLoginAt', 'name', 'recipeCount', 'role'].sort()
    );
    expect(items[0]).toMatchObject({ blocked: false, blockedAt: null, lastLoginAt: null, role: 'user', recipeCount: 0 });

    const page2 = await callRoute(listUsers, { url: '/api/admin/users?limit=3&page=2', cookie });
    expect(page2.json.data.items.map((u: { name: string }) => u.name)).toEqual(['Cook 1', 'Root Admin']);
    expect(page2.json.data.items[0].recipeCount).toBe(3);
    expect(page2.json.data.items[1].role).toBe('admin');
  });

  it('defaults to 10 per page, caps at 50 and validates the query', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    for (let i = 0; i < 11; i++) await createTestUser();
    const res = await callRoute(listUsers, { url: '/api/admin/users', cookie });
    expect(res.json.data.pagination).toMatchObject({ page: 1, limit: 10, total: 12, pages: 2 });
    expect(res.json.data.items).toHaveLength(10);
    expect((await callRoute(listUsers, { url: '/api/admin/users?limit=50', cookie })).status).toBe(200);
    expect((await callRoute(listUsers, { url: '/api/admin/users?limit=51', cookie })).status).toBe(400);
    expect((await callRoute(listUsers, { url: '/api/admin/users?page=0', cookie })).status).toBe(400);
    expect((await callRoute(listUsers, { url: '/api/admin/users?status=banned', cookie })).status).toBe(400);
  });

  it('searches name and email, case-insensitively and as a literal (no regex injection)', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    await createTestUser({ name: 'Priya Sharma', email: 'priya@kitchen.test' });
    await createTestUser({ name: 'Arjun Rao', email: 'arjun@kitchen.test' });
    await createTestUser({ name: 'Dot.Star', email: 'dotstar@kitchen.test' });
    await createTestUser({ name: 'Dotxstar', email: 'dotxstar@kitchen.test' }); // would match an unescaped "Dot.S"

    const byName = await callRoute(listUsers, { url: '/api/admin/users?search=PRIYA', cookie });
    expect(byName.json.data.items.map((u: { name: string }) => u.name)).toEqual(['Priya Sharma']);
    const byEmail = await callRoute(listUsers, { url: '/api/admin/users?search=arjun@kitchen', cookie });
    expect(byEmail.json.data.items.map((u: { name: string }) => u.name)).toEqual(['Arjun Rao']);
    expect((await callRoute(listUsers, { url: '/api/admin/users?search=kitchen.test', cookie })).json.data.pagination.total).toBe(4);

    const literal = await callRoute(listUsers, { url: `/api/admin/users?search=${encodeURIComponent('.*')}`, cookie });
    expect(literal.status).toBe(200);
    expect(literal.json.data.items).toHaveLength(0); // as a regex ".*" would match every user
    const dot = await callRoute(listUsers, { url: '/api/admin/users?search=Dot.S', cookie });
    expect(dot.json.data.items.map((u: { name: string }) => u.name)).toEqual(['Dot.Star']);
    expect((await callRoute(listUsers, { url: `/api/admin/users?search=${encodeURIComponent('(')}`, cookie })).status).toBe(200);
  });

  it('filters by status; legacy users without the `blocked` field count as active', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user: bad } = await createTestUser({ name: 'Blocked Bob', blocked: true });
    const { user: legacy } = await createTestUser({ name: 'Legacy Lou' });
    await User.collection.updateOne({ _id: legacy._id }, { $unset: { blocked: '' } });
    expect(await User.collection.findOne({ _id: legacy._id, blocked: { $exists: true } })).toBeNull();

    const blocked = await callRoute(listUsers, { url: '/api/admin/users?status=blocked', cookie });
    expect(blocked.json.data.items.map((u: { id: string }) => u.id)).toEqual([String(bad._id)]);
    const active = await callRoute(listUsers, { url: '/api/admin/users?status=active', cookie });
    const activeNames = active.json.data.items.map((u: { name: string }) => u.name);
    expect(activeNames).toContain('Legacy Lou');
    expect(activeNames).not.toContain('Blocked Bob');
    expect((await callRoute(listUsers, { url: '/api/admin/users?status=all', cookie })).json.data.pagination.total).toBe(3);
    const legacyRow = active.json.data.items.find((u: { name: string }) => u.name === 'Legacy Lou');
    expect(legacyRow.blocked).toBe(false);
  });

  it('never returns password, token or session fields', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    await createTestUser();
    const res = await callRoute(listUsers, { url: '/api/admin/users', cookie });
    expect(res.text).not.toMatch(/password|refreshTokenHash|tokenVersion|profile|favorites|"security"/i);
  });
});

describe('PATCH /api/admin/users/:id - blocking', () => {
  it('blocks end to end: the old access token dies, refresh and login are refused, unblock restores login', async () => {
    const { cookie: adminCookie } = await createTestUser({ role: 'admin' });
    const { user, password } = await createTestUser({ name: 'Target Tina' });

    // a real session through the login handler (access token carries a refresh-family id)
    const first = await signIn(user.email, password);
    expect(first.status).toBe(200);
    const session = cookieHeader({ savora_at: first.cookies.savora_at });
    const refreshCookie = cookieHeader({ savora_rt: first.cookies.savora_rt });
    expect((await callRoute(me, { cookie: session })).status).toBe(200);

    const blocked = await patch(String(user._id), adminCookie, { blocked: true });
    expect(blocked.status).toBe(200);
    expect(blocked.json.data.user).toMatchObject({ id: String(user._id), blocked: true, name: 'Target Tina' });
    expect(blocked.json.data.user.blockedAt).toEqual(expect.any(String));

    // 1. the already-issued access token stops working at once
    expect((await callRoute(me, { cookie: session })).status).toBe(401);
    // 2. the refresh token is dead too (403 + cookies cleared)
    const refreshed = await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh', cookie: refreshCookie });
    expect(refreshed.status).toBe(403);
    expect(refreshed.json.message).toBe('This account has been blocked. Contact an administrator.');
    // 3. signing in again: 403 only because the password is right, and no cookie is issued
    const denied = await signIn(user.email, password);
    expect(denied.status).toBe(403);
    expect(denied.json.message).toBe('This account has been blocked. Contact an administrator.');
    expect(denied.cookies.savora_at).toBeUndefined();
    expect(denied.cookies.savora_rt).toBeUndefined();

    // unblock: fields cleared, login works again
    const unblocked = await patch(String(user._id), adminCookie, { blocked: false });
    expect(unblocked.status).toBe(200);
    expect(unblocked.json.data.user).toMatchObject({ blocked: false, blockedAt: null });
    const stored = await User.findById(user._id).lean();
    expect(stored?.blocked).toBe(false);
    expect(stored?.blockedAt).toBeUndefined();
    expect(stored?.blockedBy).toBeUndefined();

    const again = await signIn(user.email, password);
    expect(again.status).toBe(200);
    expect((await callRoute(me, { cookie: cookieHeader({ savora_at: again.cookies.savora_at }) })).status).toBe(200);
    // the access token issued BEFORE the block stays dead (the tokenVersion bump is permanent)
    expect((await callRoute(me, { cookie: session })).status).toBe(401);
  });

  it('records who blocked, bumps tokenVersion once and revokes every refresh session', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin' });
    const { user, password } = await createTestUser();
    await signIn(user.email, password);
    await signIn(user.email, password);
    expect(await RefreshSession.countDocuments({ user: user._id, revokedAt: { $exists: false } })).toBe(2);
    const before = (await User.findById(user._id).lean())!;

    await patch(String(user._id), cookie, { blocked: true });
    const after = (await User.findById(user._id).select('+refreshTokenHash').lean())!;
    expect(after.blocked).toBe(true);
    expect(String(after.blockedBy)).toBe(String(admin._id));
    expect(after.blockedAt).toBeInstanceOf(Date);
    expect(after.tokenVersion).toBe(before.tokenVersion + 1);
    expect(after.refreshTokenHash).toBeUndefined();
    expect(await RefreshSession.countDocuments({ user: user._id, revokedAt: { $exists: false } })).toBe(0);
    expect(await RefreshSession.countDocuments({ user: user._id, revokedAt: { $exists: true } })).toBe(2);

    // blocking again changes nothing (no second bump, original timestamp kept)
    const repeat = await patch(String(user._id), cookie, { blocked: true });
    expect(repeat.status).toBe(200);
    const twice = (await User.findById(user._id).lean())!;
    expect(twice.tokenVersion).toBe(after.tokenVersion);
    expect(twice.blockedAt?.getTime()).toBe(after.blockedAt?.getTime());
  });

  it('the block is enforced by login, refresh and getSessionUser on their own (not only by the token bump)', async () => {
    const { user, password } = await createTestUser();
    const live = await signIn(user.email, password);
    const refreshCookie = cookieHeader({ savora_rt: live.cookies.savora_rt });
    const accessCookie = cookieHeader({ savora_at: live.cookies.savora_at });

    // flag only: tokenVersion and the refresh session are left untouched
    await User.updateOne({ _id: user._id }, { $set: { blocked: true } });
    expect(await RefreshSession.countDocuments({ user: user._id, revokedAt: { $exists: false } })).toBe(1);

    expect((await callRoute(me, { cookie: accessCookie })).status).toBe(401); // getSessionUser -> null
    expect((await callRoute(me, { cookie: (await createTestUserCookieFor(user._id)) })).status).toBe(401); // a token without a family id as well

    const r = await callRoute(refresh, { method: 'POST', url: '/api/auth/refresh', cookie: refreshCookie });
    expect(r.status).toBe(403);
    expect(r.json.message).toMatch(/blocked/i);
    expect(r.cookies.savora_at).toBeFalsy();

    const l = await signIn(user.email, password);
    expect(l.status).toBe(403);
    expect(l.json.message).toBe('This account has been blocked. Contact an administrator.');
  });

  it('is not an enumeration oracle: a wrong password on a blocked account looks like any other failed login', async () => {
    const { user } = await createTestUser({ blocked: true });
    const wrong = await signIn(user.email, 'definitely-wrong-1');
    const unknown = await signIn('nobody@nowhere.test', 'definitely-wrong-1');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.json).toEqual(unknown.json);
    expect(wrong.json.message).toBe('Invalid email or password');
  });

  it('keeps the temporary brute-force lockout and the admin block separate', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser({ security: { lockUntil: new Date(Date.now() + 60_000), failedLoginAttempts: 3 } });
    const res = await patch(String(user._id), cookie, { blocked: true });
    expect(res.status).toBe(200);
    const stored = (await User.findById(user._id).lean())!;
    expect(stored.security.lockUntil).toBeInstanceOf(Date); // untouched
    await patch(String(user._id), cookie, { blocked: false });
    const unblocked = (await User.findById(user._id).lean())!;
    expect(unblocked.security.lockUntil).toBeInstanceOf(Date); // unblocking is not an unlock
    expect(unblocked.security.failedLoginAttempts).toBe(3);
  });

  it('writes an admin_action audit event', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser();
    await patch(String(user._id), cookie, { blocked: true });
    await patch(String(user._id), cookie, { blocked: false });
    const events = await SecurityEvent.find({ type: 'admin_action' }).sort({ createdAt: 1 }).lean();
    expect(events.map((e) => e.details?.action)).toEqual(['user_blocked', 'user_unblocked']);
    expect(events[0]).toMatchObject({ userId: String(admin._id), details: { targetId: String(user._id) } });
  });

  describe('guards', () => {
    it('an admin cannot block themselves', async () => {
      const { user, cookie } = await createTestUser({ role: 'admin' });
      const res = await patch(String(user._id), cookie, { blocked: true });
      expect(res.status).toBe(400);
      expect(res.json.message).toBe('You cannot block your own account');
      expect((await User.findById(user._id).lean())?.blocked).toBe(false);
    });

    it('an admin cannot block another admin', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const { user: other } = await createTestUser({ role: 'admin' });
      const res = await patch(String(other._id), cookie, { blocked: true });
      expect(res.status).toBe(403);
      expect(res.json.message).toBe('Administrator accounts cannot be blocked');
      expect((await User.findById(other._id).lean())?.blocked).toBe(false);
    });

    it('an admin cannot block the system user', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const { user: system } = await createTestUser({ email: SYSTEM_USER_EMAIL, name: 'SAVORA' });
      const res = await patch(String(system._id), cookie, { blocked: true });
      expect(res.status).toBe(403);
      expect(res.json.message).toBe('The system account cannot be blocked');
      expect((await User.findById(system._id).lean())?.blocked).toBe(false);
    });

    it('validates the id and the body', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      expect((await patch('not-an-id', cookie, { blocked: true })).status).toBe(400);
      expect((await patch(String(new Types.ObjectId()), cookie, { blocked: true })).status).toBe(404);
      const { user } = await createTestUser();
      const id = String(user._id);
      expect((await patch(id, cookie, {})).status).toBe(400);
      expect((await patch(id, cookie, { blocked: 'yes' })).status).toBe(400);
      expect((await patch(id, cookie, { blocked: true, role: 'admin' })).status).toBe(400); // strict body
      expect((await User.findById(user._id).lean())?.blocked).toBe(false);
    });
  });
});

describe('DELETE /api/admin/users/:id', () => {
  it('deletes the user and cascades: recipes, images, comments, likes, favorites, sessions', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin' });
    const { user: target, password } = await createTestUser({ name: 'Doomed Dan' });
    const { user: bystander } = await createTestUser();
    await signIn(target.email, password);

    const mine = await seedRecipe(target._id, { title: 'Dan Dal', image: { url: 'https://res.cloudinary.com/demo/a.png', publicId: 'savora/recipes/dan-dal-1111' } });
    await seedRecipe(target._id, { title: 'Dan Rice' });
    const others = await seedRecipe(bystander._id, {
      title: 'Bystander Soup',
      likes: [target._id, bystander._id],
      comments: [
        { user: target._id, text: 'from Dan' },
        { user: bystander._id, text: 'from me' },
      ],
    });
    await User.updateOne({ _id: bystander._id }, { $set: { favorites: [mine._id] } });

    const res = await del(String(target._id), cookie);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({});

    expect(await User.findById(target._id)).toBeNull();
    expect(await Recipe.countDocuments({ author: target._id })).toBe(0);
    expect(deleteImage).toHaveBeenCalledWith('savora/recipes/dan-dal-1111');
    expect(await RefreshSession.countDocuments({ user: target._id })).toBe(0);
    const survivor = (await Recipe.findById(others._id).lean())!;
    expect(survivor.likes.map(String)).toEqual([String(bystander._id)]);
    expect(survivor.comments.map((c) => c.text)).toEqual(['from me']);
    expect((await User.findById(bystander._id).lean())?.favorites).toHaveLength(0);
    // the admin and bystander are untouched
    expect(await User.countDocuments()).toBe(2);
    expect(await User.findById(admin._id)).toBeTruthy();

    const event = await SecurityEvent.findOne({ type: 'admin_action' }).lean();
    expect(event?.details).toMatchObject({ action: 'user_deleted', targetId: String(target._id), recipes: 2 });
    expect((await del(String(target._id), cookie)).status).toBe(404);
  });

  it('refuses to delete yourself, another admin or the system user (nothing is removed)', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin' });
    const { user: other } = await createTestUser({ role: 'admin' });
    const { user: system } = await createTestUser({ email: SYSTEM_USER_EMAIL, name: 'SAVORA' });
    await seedRecipe(system._id, { title: 'Seeded Dish', source: 'seed' });

    const self = await del(String(admin._id), cookie);
    expect(self.status).toBe(400);
    expect(self.json.message).toBe('You cannot delete your own account');
    const peer = await del(String(other._id), cookie);
    expect(peer.status).toBe(403);
    expect(peer.json.message).toBe('Administrator accounts cannot be deleted');
    const sys = await del(String(system._id), cookie);
    expect(sys.status).toBe(403);
    expect(sys.json.message).toBe('The system account cannot be deleted');

    expect(await User.countDocuments()).toBe(3);
    expect(await Recipe.countDocuments({ author: system._id })).toBe(1);
    expect((await del('nope', cookie)).status).toBe(400);
  });
});

/** A valid access token WITHOUT a refresh-family id (as createTestUser issues), for the "token has no sid" path. */
async function createTestUserCookieFor(userId: Types.ObjectId): Promise<string> {
  const { signAccessToken } = await import('@/lib/auth/tokens');
  const doc = (await User.findById(userId).lean())!;
  return `savora_at=${await signAccessToken({ sub: String(userId), role: doc.role, tv: doc.tokenVersion ?? 0 })}`;
}
