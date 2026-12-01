import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { getCartAnalytics } from '@/features/admin/server/cart-analytics';
import { ingredientSeedData } from '@/lib/seed/data/ingredients';
import seedModule, { buildSeedCartEvents, cartAnalyticsSeedModule, type SeedCatalogueItem } from '@/lib/seed/modules/cart-analytics';
import type { SeedContext } from '@/lib/seed/types';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { Ingredient } from '@/models/Ingredient';
import { createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

async function ctxWith(opts: { demo?: boolean; admin?: boolean; force?: boolean } = {}) {
  const demo = await createTestUser({ name: 'Demo Seed' });
  const admin = await createTestUser({ role: 'admin', name: 'Admin Seed' });
  const system = await createTestUser();
  const log: string[] = [];
  const ctx = {
    force: !!opts.force,
    log: (m: string) => void log.push(m),
    users: { admin: opts.admin === false ? null : admin.user, demo: opts.demo === false ? null : demo.user, system: system.user },
  } as unknown as SeedContext;
  return { ctx, demo: demo.user, admin: admin.user, log };
}

const seedStore = () => Ingredient.insertMany(ingredientSeedData);

describe('cart-analytics seed module', () => {
  it('is registered (order 95, default export) and does not collide with other modules', () => {
    expect(cartAnalyticsSeedModule.name).toBe('cart-analytics');
    expect(cartAnalyticsSeedModule.order).toBe(95);
    expect(seedModule).toBe(cartAnalyticsSeedModule);
  });

  it('skips (never throws) without a demo / admin user or without store ingredients', async () => {
    const none = await ctxWith({ demo: false, admin: false });
    expect(await cartAnalyticsSeedModule.run(none.ctx)).toBe('skipped');
    const { ctx } = await ctxWith();
    expect(await cartAnalyticsSeedModule.run(ctx)).toMatch(/^skipped/);
    expect(await CartEvent.countDocuments()).toBe(0);
  });

  it('creates ~300 seeded events for the demo and admin users only, spread over 30 days, plus a demo cart', async () => {
    await seedStore();
    const { ctx, demo, admin } = await ctxWith();
    const summary = await cartAnalyticsSeedModule.run(ctx);
    expect(summary).toMatch(/cart events over 30 days, demo cart of \d+ items/);

    const events = await CartEvent.find().lean();
    expect(events.length).toBeGreaterThanOrEqual(250);
    expect(events.length).toBeLessThanOrEqual(400);
    expect(events.every((e) => e.seeded === true)).toBe(true);
    const owners = new Set(events.map((e) => String(e.user)));
    expect([...owners].sort()).toEqual([String(demo._id), String(admin._id)].sort());

    // spread over the last 30 days, never in the future
    const now = Date.now();
    const times = events.map((e) => e.createdAt.getTime());
    expect(Math.max(...times)).toBeLessThanOrEqual(now);
    expect(now - Math.min(...times)).toBeLessThanOrEqual(31 * 86_400_000);
    expect(now - Math.min(...times)).toBeGreaterThan(20 * 86_400_000);
    const days = new Set(times.map((t) => new Date(t).toISOString().slice(0, 10)));
    expect(days.size).toBeGreaterThanOrEqual(15);

    // prices / names come from the catalogue
    const catalogue = new Map((await Ingredient.find().lean()).map((i) => [String(i._id), i]));
    for (const e of events) {
      const ing = catalogue.get(String(e.ingredient));
      expect(ing, 'event points at a real ingredient').toBeTruthy();
      expect(e.unitPrice).toBe(ing!.pricePerUnit);
      expect(e.name).toBe(ing!.name);
    }

    // staples dominate
    const added = new Map<string, number>();
    for (const e of events) if (e.action === 'add') added.set(e.name, (added.get(e.name) ?? 0) + e.quantity);
    const ranked = [...added].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    expect(ranked.slice(0, 5).filter((n) => ['Tomatoes', 'Onions', 'Basmati Rice', 'Potatoes', 'Milk'].includes(n)).length).toBeGreaterThanOrEqual(3);

    // the demo user is vegetarian: no meat, seafood or eggs
    const demoNames = new Set(events.filter((e) => String(e.user) === String(demo._id)).map((e) => e.category + ':' + e.name));
    expect([...demoNames].some((n) => /^(Meat|Seafood):|:Eggs$/.test(n))).toBe(false);

    // the demo user's current cart
    const snap = await CartSnapshot.findOne({ user: demo._id }).lean();
    expect(snap).toBeTruthy();
    expect(snap!.itemCount).toBeGreaterThan(0);
    expect(snap!.total).toBeGreaterThan(snap!.subtotal);
    expect(await CartSnapshot.countDocuments()).toBe(1);

    // and the admin analytics can read it
    const analytics = await getCartAnalytics(30);
    expect(analytics.popularItems).toHaveLength(10);
    expect(analytics.cartValue.activeCarts).toBe(1);
    expect(analytics.trends.totals.added).toBeGreaterThan(analytics.trends.totals.removed);
  });

  it('has a believable funnel: add > remove > purchase, and per user + ingredient purchased + removed <= added', async () => {
    await seedStore();
    const { ctx } = await ctxWith();
    await cartAnalyticsSeedModule.run(ctx);
    const events = await CartEvent.find().lean();
    const sum = (a: string) => events.filter((e) => e.action === a).reduce((s, e) => s + e.quantity, 0);
    expect(sum('add')).toBeGreaterThan(sum('remove'));
    expect(sum('remove')).toBeGreaterThan(sum('purchase'));
    expect(sum('purchase')).toBeGreaterThan(0);

    const per = new Map<string, { add: number; remove: number; purchase: number }>();
    for (const e of events) {
      const key = `${e.user}|${e.ingredient}`;
      const row = per.get(key) ?? { add: 0, remove: 0, purchase: 0 };
      row[e.action] += e.quantity;
      per.set(key, row);
    }
    for (const row of per.values()) expect(row.remove + row.purchase).toBeLessThanOrEqual(row.add);
  });

  it('is idempotent; --force rebuilds only the seeded events and keeps real ones', async () => {
    await seedStore();
    const { ctx, demo } = await ctxWith();
    await cartAnalyticsSeedModule.run(ctx);
    const first = await CartEvent.countDocuments();

    expect(await cartAnalyticsSeedModule.run(ctx)).toContain('already present');
    expect(await CartEvent.countDocuments()).toBe(first);

    // a real event of the demo user (not flagged seeded)
    const tomato = await Ingredient.findOne({ name: 'Tomatoes' });
    await CartEvent.create({ user: demo._id, ingredient: tomato!._id, name: 'Tomatoes', category: 'Vegetables', imageUrl: '', action: 'add', quantity: 1, unitPrice: 40 });

    await cartAnalyticsSeedModule.run({ ...ctx, force: true } as SeedContext);
    expect(await CartEvent.countDocuments({ seeded: true })).toBe(first);
    expect(await CartEvent.countDocuments({ seeded: { $ne: true } })).toBe(1);
    expect(await CartSnapshot.countDocuments({ user: demo._id })).toBe(1);
  });

  it('never overwrites a real cart snapshot without --force', async () => {
    await seedStore();
    const { ctx, demo } = await ctxWith();
    const tomato = await Ingredient.findOne({ name: 'Tomatoes' });
    await CartSnapshot.create({ user: demo._id, items: [{ ingredient: tomato!._id, name: 'Tomatoes', quantity: 777, unitPrice: 40 }], itemCount: 777, subtotal: 31080, total: 36674.4 });
    await cartAnalyticsSeedModule.run(ctx);
    expect((await CartSnapshot.findOne({ user: demo._id }).lean())!.itemCount).toBe(777);
    await cartAnalyticsSeedModule.run({ ...ctx, force: true } as SeedContext);
    expect((await CartSnapshot.findOne({ user: demo._id }).lean())!.itemCount).not.toBe(777);
  });

  it('works with only the admin user (no demo cart)', async () => {
    await seedStore();
    const { ctx, admin } = await ctxWith({ demo: false });
    const summary = await cartAnalyticsSeedModule.run(ctx);
    expect(summary).toMatch(/cart events over 30 days$/);
    expect(await CartEvent.countDocuments({ user: admin._id })).toBeGreaterThan(100);
    expect(await CartSnapshot.countDocuments()).toBe(0);
  });
});

describe('buildSeedCartEvents (pure)', () => {
  const catalogue: SeedCatalogueItem[] = ['Tomatoes', 'Onions', 'Milk', 'Chicken Breast', 'Eggs', 'Salmon'].map((name, i) => ({
    _id: new Types.ObjectId(),
    name,
    category: i === 3 ? 'Meat' : i === 5 ? 'Seafood' : i === 2 ? 'Dairy' : 'Vegetables',
    imageUrl: '',
    pricePerUnit: 10 + i,
  }));
  const users = [{ id: new Types.ObjectId(), vegetarian: true, sessions: 8, keepOpenCart: true }];

  it('is deterministic for a given seed and clock', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const a = buildSeedCartEvents({ catalogue, users, now });
    const b = buildSeedCartEvents({ catalogue, users, now });
    expect(a.events).toEqual(b.events);
    expect(buildSeedCartEvents({ catalogue, users, now, seed: 7 }).events).not.toEqual(a.events);
  });

  it('keeps vegetarians away from meat, seafood and eggs and leaves the newest session open', () => {
    const now = new Date('2026-06-15T12:00:00Z');
    const { events, openCarts } = buildSeedCartEvents({ catalogue, users, now });
    expect(events.some((e) => ['Chicken Breast', 'Salmon', 'Eggs'].includes(e.name))).toBe(false);
    const open = openCarts.get(String(users[0].id))!;
    expect(open.length).toBeGreaterThanOrEqual(2);
    expect(events.every((e) => e.createdAt.getTime() <= now.getTime())).toBe(true);
  });
});
