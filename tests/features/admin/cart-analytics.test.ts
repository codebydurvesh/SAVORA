import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { Types } from 'mongoose';
import { GET } from '@/app/api/admin/cart-analytics/route';
import { getCartAnalytics } from '@/features/admin/server/cart-analytics';
import type { CartAction, CartAnalytics } from '@/features/admin/types';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const NOW = new Date('2026-06-15T12:00:00Z');
const daysAgo = (n: number, hour = 9) => new Date(Date.UTC(2026, 5, 15 - n, hour, 0, 0));

interface Ev {
  user: Types.ObjectId;
  ingredient: Types.ObjectId;
  action: CartAction;
  quantity: number;
  at: Date;
  name?: string;
  category?: string;
  imageUrl?: string;
}
async function events(list: Ev[]) {
  await CartEvent.insertMany(
    list.map((e) => ({
      user: e.user,
      ingredient: e.ingredient,
      name: e.name ?? 'Tomatoes',
      category: e.category ?? 'Vegetables',
      imageUrl: e.imageUrl ?? 'https://img.test/x.jpg',
      action: e.action,
      quantity: e.quantity,
      unitPrice: 10,
      createdAt: e.at,
    }))
  );
}
const oid = () => new Types.ObjectId();

describe('GET /api/admin/cart-analytics (auth + contract)', () => {
  it('401 for anonymous callers, 403 for regular users', async () => {
    expect((await callRoute(GET, { url: '/api/admin/cart-analytics' })).status).toBe(401);
    const { cookie } = await createTestUser({ role: 'user' });
    expect((await callRoute(GET, { url: '/api/admin/cart-analytics', cookie })).status).toBe(403);
  });

  it('answers admins with the CartAnalytics contract (default 30 days, zero-filled when there is no data)', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await callRoute(GET, { url: '/api/admin/cart-analytics', cookie });
    expect(res.status).toBe(200);
    const data = res.json.data as CartAnalytics;
    expect(Object.keys(data).sort()).toEqual(['cartValue', 'days', 'popularItems', 'trends']);
    expect(data.days).toBe(30);
    expect(data.popularItems).toEqual([]);
    expect(data.trends.daily).toHaveLength(30);
    expect(data.trends.totals).toEqual({ added: 0, purchased: 0, removed: 0 });
    expect(data.cartValue).toEqual({ activeCarts: 0, totalValue: 0, averageValue: 0, largestValue: 0, topCarts: [] });
  });

  it('accepts 7 / 30 / 90 only', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    for (const days of [7, 30, 90]) {
      const res = await callRoute(GET, { url: `/api/admin/cart-analytics?days=${days}`, cookie });
      expect(res.status).toBe(200);
      expect(res.json.data.days).toBe(days);
      expect(res.json.data.trends.daily).toHaveLength(days);
    }
    for (const bad of ['15', '0', '-7', 'abc', '7;drop']) {
      expect((await callRoute(GET, { url: `/api/admin/cart-analytics?days=${bad}`, cookie })).status, bad).toBe(400);
    }
  });
});

describe('getCartAnalytics: trends', () => {
  it('buckets by UTC day, zero-fills every day of the window and sums the window totals', async () => {
    const u = oid();
    const ing = oid();
    await events([
      { user: u, ingredient: ing, action: 'add', quantity: 3, at: daysAgo(0) },
      { user: u, ingredient: ing, action: 'add', quantity: 2, at: daysAgo(0, 1) },
      { user: u, ingredient: ing, action: 'remove', quantity: 1, at: daysAgo(0) },
      { user: u, ingredient: ing, action: 'purchase', quantity: 4, at: daysAgo(2) },
      { user: u, ingredient: ing, action: 'add', quantity: 7, at: daysAgo(6) },
      { user: u, ingredient: ing, action: 'add', quantity: 100, at: daysAgo(7) }, // outside a 7-day window
    ]);
    const a = await getCartAnalytics(7, NOW);
    expect(a.days).toBe(7);
    expect(a.trends.daily.map((d) => d.date)).toEqual([
      '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12', '2026-06-13', '2026-06-14', '2026-06-15',
    ]);
    expect(a.trends.daily[0]).toEqual({ date: '2026-06-09', added: 7, purchased: 0, removed: 0 });
    expect(a.trends.daily[4]).toEqual({ date: '2026-06-13', added: 0, purchased: 4, removed: 0 });
    expect(a.trends.daily[6]).toEqual({ date: '2026-06-15', added: 5, purchased: 0, removed: 1 });
    expect(a.trends.daily[1]).toEqual({ date: '2026-06-10', added: 0, purchased: 0, removed: 0 });
    expect(a.trends.totals).toEqual({ added: 12, purchased: 4, removed: 1 });
    // totals are exactly the sum of the buckets
    const sum = a.trends.daily.reduce((t, d) => ({ added: t.added + d.added, purchased: t.purchased + d.purchased, removed: t.removed + d.removed }), { added: 0, purchased: 0, removed: 0 });
    expect(sum).toEqual(a.trends.totals);
  });

  it('the window filter applies to trends and popular items; a longer window includes older events', async () => {
    const u = oid();
    const ing = oid();
    await events([
      { user: u, ingredient: ing, action: 'add', quantity: 1, at: daysAgo(1) },
      { user: u, ingredient: ing, action: 'add', quantity: 10, at: daysAgo(20) },
      { user: u, ingredient: ing, action: 'add', quantity: 100, at: daysAgo(60) },
    ]);
    expect((await getCartAnalytics(7, NOW)).trends.totals.added).toBe(1);
    expect((await getCartAnalytics(30, NOW)).trends.totals.added).toBe(11);
    const ninety = await getCartAnalytics(90, NOW);
    expect(ninety.trends.totals.added).toBe(111);
    expect(ninety.trends.daily).toHaveLength(90);
    expect(ninety.popularItems[0].added).toBe(111);
    expect((await getCartAnalytics(7, NOW)).popularItems[0].added).toBe(1);
  });

  it('uses UTC day boundaries (23:59 and 00:00 land in different buckets)', async () => {
    const u = oid();
    const ing = oid();
    await events([
      { user: u, ingredient: ing, action: 'add', quantity: 1, at: new Date('2026-06-14T23:59:59Z') },
      { user: u, ingredient: ing, action: 'add', quantity: 2, at: new Date('2026-06-15T00:00:00Z') },
    ]);
    const a = await getCartAnalytics(7, NOW);
    expect(a.trends.daily.find((d) => d.date === '2026-06-14')?.added).toBe(1);
    expect(a.trends.daily.find((d) => d.date === '2026-06-15')?.added).toBe(2);
  });
});

describe('getCartAnalytics: popular items', () => {
  it('ranks by units added, then distinct users, then name; counts purchases / removals; max 10; add-less items are not popular', async () => {
    const [u1, u2, u3] = [oid(), oid(), oid()];
    const [big, wide, narrow, onlyBought] = [oid(), oid(), oid(), oid()];
    await events([
      { user: u1, ingredient: big, action: 'add', quantity: 30, at: daysAgo(1), name: 'Onions' },
      { user: u1, ingredient: big, action: 'remove', quantity: 5, at: daysAgo(1), name: 'Onions' },
      { user: u1, ingredient: big, action: 'purchase', quantity: 20, at: daysAgo(1), name: 'Onions' },
      // Milk and Cumin both have 11 units added; three different shoppers beat one
      { user: u1, ingredient: wide, action: 'add', quantity: 4, at: daysAgo(2), name: 'Milk' },
      { user: u2, ingredient: wide, action: 'add', quantity: 3, at: daysAgo(2), name: 'Milk' },
      { user: u3, ingredient: wide, action: 'add', quantity: 3, at: daysAgo(3), name: 'Milk' },
      { user: u1, ingredient: wide, action: 'add', quantity: 1, at: daysAgo(3), name: 'Milk' },
      { user: u1, ingredient: narrow, action: 'add', quantity: 11, at: daysAgo(2), name: 'Cumin' },
      { user: u1, ingredient: onlyBought, action: 'purchase', quantity: 50, at: daysAgo(2), name: 'Salt' },
    ]);
    const a = await getCartAnalytics(30, NOW);
    expect(a.popularItems.map((p) => [p.name, p.added, p.users])).toEqual([['Onions', 30, 1], ['Milk', 11, 3], ['Cumin', 11, 1]]);
  });

  it('breaks ties by distinct users', async () => {
    const [u1, u2, u3] = [oid(), oid(), oid()];
    const [one, three] = [oid(), oid()];
    await events([
      { user: u1, ingredient: one, action: 'add', quantity: 9, at: daysAgo(1), name: 'Aaa' },
      { user: u1, ingredient: three, action: 'add', quantity: 3, at: daysAgo(1), name: 'Zzz' },
      { user: u2, ingredient: three, action: 'add', quantity: 3, at: daysAgo(1), name: 'Zzz' },
      { user: u3, ingredient: three, action: 'add', quantity: 3, at: daysAgo(1), name: 'Zzz' },
    ]);
    const a = await getCartAnalytics(7, NOW);
    expect(a.popularItems.map((p) => [p.name, p.added, p.users])).toEqual([['Zzz', 9, 3], ['Aaa', 9, 1]]);
  });

  it('reports added / purchased / removed, distinct adders and the newest name, image and category', async () => {
    const [u1, u2] = [oid(), oid()];
    const ing = oid();
    await events([
      { user: u1, ingredient: ing, action: 'add', quantity: 2, at: daysAgo(5), name: 'Old name', category: 'Other', imageUrl: 'https://img.test/old.jpg' },
      { user: u1, ingredient: ing, action: 'add', quantity: 1, at: daysAgo(1), name: 'Tomatoes', category: 'Vegetables', imageUrl: 'https://img.test/new.jpg' },
      { user: u2, ingredient: ing, action: 'purchase', quantity: 4, at: daysAgo(2), name: 'Older still', category: 'Other', imageUrl: 'https://img.test/x.jpg' },
      { user: u2, ingredient: ing, action: 'remove', quantity: 1, at: daysAgo(3), name: 'Older still', category: 'Other', imageUrl: 'https://img.test/x.jpg' },
    ]);
    const [item] = (await getCartAnalytics(30, NOW)).popularItems;
    expect(item).toEqual({
      ingredientId: String(ing),
      name: 'Tomatoes',
      imageUrl: 'https://img.test/new.jpg',
      category: 'Vegetables',
      added: 3,
      purchased: 4,
      removed: 1,
      users: 1, // u2 never ADDED it
    });
  });

  it('returns at most 10 items', async () => {
    const u = oid();
    await events(Array.from({ length: 14 }, (_, i) => ({ user: u, ingredient: oid(), action: 'add' as const, quantity: i + 1, at: daysAgo(1), name: `Item ${i}` })));
    const a = await getCartAnalytics(30, NOW);
    expect(a.popularItems).toHaveLength(10);
    expect(a.popularItems[0].added).toBe(14);
    expect(a.popularItems[9].added).toBe(5);
  });
});

describe('getCartAnalytics: cart value', () => {
  async function snapshot(name: string, total: number, itemCount: number, updatedAt = daysAgo(0)) {
    const { user } = await createTestUser({ name });
    await CartSnapshot.create({
      user: user._id,
      items: itemCount > 0 ? [{ ingredient: oid(), name: 'X', quantity: itemCount, unitPrice: 1 }] : [],
      itemCount,
      subtotal: Math.round((total / 1.18) * 100) / 100,
      total,
      updatedAt,
    });
    return user;
  }

  it('sums the active carts (subtotal + GST), averages them and lists the biggest ones with the user NAME only', async () => {
    const big = await snapshot('Big Basket', 590, 9);
    await snapshot('Small Basket', 118, 1);
    await snapshot('Mid Basket', 236.5, 3);
    await snapshot('Empty Basket', 0, 0); // not an active cart
    const a = await getCartAnalytics(30, NOW);
    expect(a.cartValue.activeCarts).toBe(3);
    expect(a.cartValue.totalValue).toBe(944.5);
    expect(a.cartValue.averageValue).toBe(314.83);
    expect(a.cartValue.largestValue).toBe(590);
    expect(a.cartValue.topCarts.map((c) => [c.userName, c.value, c.itemCount])).toEqual([
      ['Big Basket', 590, 9],
      ['Mid Basket', 236.5, 3],
      ['Small Basket', 118, 1],
    ]);
    expect(a.cartValue.topCarts[0].userId).toBe(String(big._id));
    expect(a.cartValue.topCarts[0].updatedAt).toBe(daysAgo(0).toISOString());
    // never an email address anywhere in the payload
    expect(JSON.stringify(a)).not.toContain('@');
    expect(Object.keys(a.cartValue.topCarts[0]).sort()).toEqual(['itemCount', 'updatedAt', 'userId', 'userName', 'value']);
  });

  it('cart value is the current state: it ignores the days window', async () => {
    await snapshot('Old Cart', 100, 2, daysAgo(80));
    for (const days of [7, 30, 90]) expect((await getCartAnalytics(days, NOW)).cartValue.activeCarts).toBe(1);
  });

  it('lists at most 10 carts (best first) while the stats cover all of them', async () => {
    for (let i = 1; i <= 12; i++) await snapshot(`Shopper ${i}`, i * 100, i);
    const { cartValue } = await getCartAnalytics(30, NOW);
    expect(cartValue.activeCarts).toBe(12);
    expect(cartValue.topCarts).toHaveLength(10);
    expect(cartValue.topCarts[0].value).toBe(1200);
    expect(cartValue.topCarts[9].value).toBe(300);
    expect(cartValue.totalValue).toBe(7800);
    expect(cartValue.averageValue).toBe(650);
  });

  it('survives a snapshot whose user no longer exists', async () => {
    await CartSnapshot.create({ user: oid(), items: [{ ingredient: oid(), name: 'X', quantity: 1, unitPrice: 5 }], itemCount: 1, subtotal: 5, total: 5.9 });
    const { cartValue } = await getCartAnalytics(30, NOW);
    expect(cartValue.topCarts[0].userName).toBe('Deleted user');
  });
});
