/** Pantry seed module: demo kitchen, idempotency, defensive skip, and that the seeded data tells the demo story. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 99 })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { signAccessToken } from '@/lib/auth/tokens';
import { PantryItem } from '@/models/PantryItem';
import { Recipe } from '@/models/Recipe';
import coreSeed from '@/lib/seed/modules/core';
import pantrySeed from '@/lib/seed/modules/pantry';
import { ensureSeedUsers } from '@/lib/seed/users';
import type { SeedContext } from '@/lib/seed/types';
import * as listRoute from '@/app/api/pantry/route';
import * as analyticsRoute from '@/app/api/pantry/analytics/route';
import * as useItUpRoute from '@/app/api/pantry/use-it-up/route';
import { callRoute, setupTestDB } from '../../helpers';

setupTestDB();

async function makeCtx(): Promise<SeedContext> {
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);
  return { force: false, log, users: await ensureSeedUsers({ force: false, log }) };
}

const cookieFor = async (user: { _id: unknown; role: string; tokenVersion?: number }) =>
  `savora_at=${await signAccessToken({ sub: String(user._id), role: user.role, tv: user.tokenVersion ?? 0 })}`;

describe('pantry seed module', () => {
  it('declares order 40 and the real SeedModule shape', () => {
    expect(pantrySeed).toMatchObject({ name: 'pantry', order: 40 });
    expect(typeof pantrySeed.run).toBe('function');
  });

  it('skips (no throw) when there is no demo user', async () => {
    const ctx = await makeCtx();
    const summary = await pantrySeed.run({ ...ctx, users: { ...ctx.users, demo: null } });
    expect(summary).toBe('skipped');
    expect(await PantryItem.countDocuments()).toBe(0);
  });

  it('seeds a staggered kitchen plus history, idempotently, without touching user-created items', async () => {
    const ctx = await makeCtx();
    const demo = ctx.users.demo!;
    const first = await pantrySeed.run(ctx);
    expect(first).toMatch(/active/);
    const active = await PantryItem.countDocuments({ user: demo._id, status: 'active', source: 'seed' });
    const history = await PantryItem.countDocuments({ user: demo._id, status: { $ne: 'active' }, source: 'seed' });
    expect(active).toBe(19);
    expect(history).toBe(30);

    await PantryItem.create({ user: demo._id, name: 'My own item', quantity: 1, unit: 'piece', expiresAt: new Date(Date.now() + 86_400_000), source: 'manual' });
    await pantrySeed.run(ctx);
    expect(await PantryItem.countDocuments({ user: demo._id, source: 'seed' })).toBe(49);
    expect(await PantryItem.countDocuments({ user: demo._id, source: 'manual' })).toBe(1);
  });

  it('tells the demo story: every tier is present, nothing non-vegetarian, 9-day streak, badges, populated charts', async () => {
    const ctx = await makeCtx();
    const demo = ctx.users.demo!;
    await pantrySeed.run(ctx);
    const cookie = await cookieFor(demo);

    const list = await callRoute(listRoute.GET, { url: '/api/pantry?status=active', cookie });
    expect(Array.isArray(list.json.data)).toBe(true);
    expect(list.json.data).toHaveLength(19);
    const tiers = new Set(list.json.data.map((i: { tier: string }) => i.tier));
    for (const t of ['expired', 'critical', 'soon', 'watch', 'fresh']) expect(tiers.has(t)).toBe(true);
    expect(list.json.data.map((i: { name: string }) => i.name.toLowerCase()).join(' ')).not.toMatch(/chicken|egg|fish|mutton|beef|pork/);
    expect(list.json.data.every((i: { expiresAt: string }) => i.expiresAt.endsWith('T18:29:59.999Z'))).toBe(true);
    const foodIds = list.json.data.filter((i: { foodId?: string }) => i.foodId).length;
    expect(foodIds).toBeGreaterThanOrEqual(17); // nearly everything is a catalogue food

    const analytics = await callRoute(analyticsRoute.GET, { url: '/api/pantry/analytics?weeks=12', cookie });
    const a = analytics.json.data;
    expect(a.streak.current).toBe(9);
    expect(a.badges.find((b: { id: string }) => b.id === 'week-warrior').earned).toBe(true);
    expect(a.score.value).not.toBeNull();
    expect(a.totals.wasted.count).toBe(8);
    expect(a.totals.donated.count).toBe(2);
    expect(a.rescuedCount).toBeGreaterThanOrEqual(8);
    expect(a.weekly.filter((w: { consumedValue: number }) => w.consumedValue > 0).length).toBeGreaterThanOrEqual(6);
    expect(a.byReason.length).toBeGreaterThanOrEqual(3);
    expect(a.tips.length).toBeGreaterThan(0);
  });

  it('Use It Up has something to show the (vegetarian, peanut-allergic) demo user from the core recipes', async () => {
    const ctx = await makeCtx();
    await coreSeed.run(ctx);
    expect(await Recipe.countDocuments()).toBeGreaterThan(10);
    await pantrySeed.run(ctx);
    const cookie = await cookieFor(ctx.users.demo!);
    const r = await callRoute(useItUpRoute.GET, { url: '/api/pantry/use-it-up?maxMissing=4', cookie });
    expect(r.status).toBe(200);
    expect(r.json.data.meta.mode).toBe('rescue');
    expect(r.json.data.basket.length).toBeGreaterThan(3);
    expect(r.json.data.recipes.length).toBeGreaterThan(0);
    for (const m of r.json.data.recipes) {
      const recipe = await Recipe.findById(m.recipeId).lean();
      expect(recipe?.allergens ?? []).not.toContain('peanuts');
      expect(recipe?.dietTags ?? []).toContain('vegetarian');
    }
  });
});
