import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { Types } from 'mongoose';
import { POST } from '@/app/api/cart/track/route';
import { GST_RATE } from '@/lib/constants';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { Ingredient } from '@/models/Ingredient';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

async function store() {
  const [tomato, rice, saffron] = await Ingredient.create([
    { name: 'Tomatoes', image: { url: 'https://img.test/tomato.jpg' }, category: 'Vegetables', unit: 'kg', pricePerUnit: 40 },
    { name: 'Basmati Rice', image: { url: 'https://img.test/rice.jpg' }, category: 'Grains', unit: 'kg', pricePerUnit: 120 },
    { name: 'Saffron', image: { url: 'https://img.test/saffron.jpg' }, category: 'Spices', unit: 'g', pricePerUnit: 99.99 },
  ]);
  return { tomato, rice, saffron };
}

const track = (cookie: string | undefined, body: unknown) => callRoute(POST, { method: 'POST', url: '/api/cart/track', body, cookie });
const oid = () => new Types.ObjectId().toString();

describe('POST /api/cart/track', () => {
  it('requires a signed-in user (401 for anonymous callers, nothing is stored)', async () => {
    const { tomato } = await store();
    const res = await track(undefined, { events: [{ ingredientId: String(tomato._id), action: 'add', quantity: 1 }], cart: [] });
    expect(res.status).toBe(401);
    expect(await CartEvent.countDocuments()).toBe(0);
  });

  it('is not admin-only: a regular user may track', async () => {
    const { cookie } = await createTestUser({ role: 'user' });
    const res = await track(cookie, { events: [], cart: [] });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ success: true, data: { recorded: 0 } });
  });

  it('stores events with the price, name, category and image read from the DB - never from the client', async () => {
    const { tomato, rice } = await store();
    const { user, cookie } = await createTestUser();
    const res = await track(cookie, {
      events: [
        // a hostile / buggy client tries to set the price, the name and another user
        { ingredientId: String(tomato._id), action: 'add', quantity: 3, price: 0.01, unitPrice: 0.01, name: 'FREE', user: oid(), createdAt: '2001-01-01T00:00:00Z' },
        { ingredientId: String(rice._id), action: 'purchase', quantity: 1, price: 1 },
      ],
      cart: [],
      price: 5,
    });
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ recorded: 2 });

    const events = await CartEvent.find().sort({ action: 1 }).lean();
    expect(events).toHaveLength(2);
    const add = events.find((e) => e.action === 'add')!;
    expect(add).toMatchObject({ name: 'Tomatoes', category: 'Vegetables', imageUrl: 'https://img.test/tomato.jpg', quantity: 3, unitPrice: 40 });
    expect(String(add.user)).toBe(String(user._id));
    expect(String(add.ingredient)).toBe(String(tomato._id));
    expect(add.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000); // the server's clock, not the client's
    expect(add.seeded).toBeUndefined();
    expect(events.find((e) => e.action === 'purchase')).toMatchObject({ name: 'Basmati Rice', unitPrice: 120, quantity: 1 });
  });

  it('silently drops unknown ingredient ids (events and cart lines)', async () => {
    const { tomato } = await store();
    const { user, cookie } = await createTestUser();
    const res = await track(cookie, {
      events: [
        { ingredientId: oid(), action: 'add', quantity: 2 },
        { ingredientId: String(tomato._id), action: 'add', quantity: 1 },
      ],
      cart: [
        { ingredientId: oid(), quantity: 4 },
        { ingredientId: String(tomato._id), quantity: 1 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.json.data.recorded).toBe(1);
    expect(await CartEvent.countDocuments()).toBe(1);
    const snap = await CartSnapshot.findOne({ user: user._id }).lean();
    expect(snap?.items).toHaveLength(1);
    expect(snap).toMatchObject({ itemCount: 1, subtotal: 40 });
  });

  it('replaces the snapshot with the submitted cart (prices from the DB, GST on top) and clears it for an empty cart', async () => {
    const { tomato, rice, saffron } = await store();
    const { user, cookie } = await createTestUser();

    await track(cookie, {
      events: [],
      cart: [
        { ingredientId: String(tomato._id), quantity: 2 },
        { ingredientId: String(rice._id), quantity: 1 },
      ],
    });
    let snap = await CartSnapshot.findOne({ user: user._id }).lean();
    expect(snap).toMatchObject({ itemCount: 3, subtotal: 200 });
    expect(snap!.total).toBeCloseTo(200 * (1 + GST_RATE), 2);
    expect(snap!.items.map((i) => [i.name, i.quantity, i.unitPrice])).toEqual([['Tomatoes', 2, 40], ['Basmati Rice', 1, 120]]);

    // a different cart REPLACES (it is not merged)
    await track(cookie, { events: [], cart: [{ ingredientId: String(saffron._id), quantity: 3 }, { ingredientId: String(saffron._id), quantity: 1 }] });
    snap = await CartSnapshot.findOne({ user: user._id }).lean();
    expect(await CartSnapshot.countDocuments({ user: user._id })).toBe(1);
    expect(snap!.items).toHaveLength(1); // the duplicate line was merged
    expect(snap).toMatchObject({ itemCount: 4, subtotal: 399.96 });
    expect(snap!.total).toBeCloseTo(399.96 * 1.18, 2);

    // an empty cart deletes it
    await track(cookie, { events: [], cart: [] });
    expect(await CartSnapshot.countDocuments({ user: user._id })).toBe(0);
  });

  it('only touches the caller: other users keep their snapshots', async () => {
    const { tomato, rice } = await store();
    const a = await createTestUser();
    const b = await createTestUser();
    await track(a.cookie, { events: [], cart: [{ ingredientId: String(tomato._id), quantity: 1 }] });
    await track(b.cookie, { events: [], cart: [{ ingredientId: String(rice._id), quantity: 2 }] });
    await track(b.cookie, { events: [], cart: [] });
    expect(await CartSnapshot.countDocuments({ user: a.user._id })).toBe(1);
    expect(await CartSnapshot.countDocuments({ user: b.user._id })).toBe(0);
  });

  it('validates the body: at most 50 events and 100 cart lines, whole quantities 1..999, ObjectId ids, known actions', async () => {
    const { tomato } = await store();
    const { cookie } = await createTestUser();
    const id = String(tomato._id);
    const ev = (over: Record<string, unknown> = {}) => ({ ingredientId: id, action: 'add', quantity: 1, ...over });

    expect((await track(cookie, { events: Array.from({ length: 51 }, () => ev()), cart: [] })).status).toBe(400);
    expect((await track(cookie, { events: Array.from({ length: 50 }, () => ev()), cart: [] })).status).toBe(200);
    expect((await track(cookie, { events: [], cart: Array.from({ length: 101 }, () => ({ ingredientId: id, quantity: 1 })) })).status).toBe(400);
    expect((await track(cookie, { events: [], cart: Array.from({ length: 100 }, () => ({ ingredientId: id, quantity: 1 })) })).status).toBe(200);

    for (const bad of [ev({ quantity: 0 }), ev({ quantity: 1000 }), ev({ quantity: 1.5 }), ev({ quantity: -1 }), ev({ quantity: '2' }), ev({ ingredientId: 'nope' }), ev({ action: 'steal' })]) {
      const res = await track(cookie, { events: [bad], cart: [] });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    // an operator-injection attempt never reaches a query: the body WAF (403) or the ObjectId check (400) stops it
    expect([400, 403]).toContain((await track(cookie, { events: [ev({ ingredientId: '{"$ne":null}' })], cart: [] })).status);
    expect((await track(cookie, { events: [ev({ ingredientId: { $ne: null } })], cart: [] })).status).toBeGreaterThanOrEqual(400);
    expect((await track(cookie, { events: [], cart: [{ ingredientId: id, quantity: 0 }] })).status).toBe(400);
    expect((await track(cookie, { events: 'x', cart: [] })).status).toBe(400);
    expect((await track(cookie, { cart: [] })).status).toBe(400);
    expect((await track(cookie, [])).status).toBe(400);
  });

  it('a rejected request stores nothing', async () => {
    const { tomato } = await store();
    const { cookie } = await createTestUser();
    const res = await track(cookie, {
      events: [{ ingredientId: String(tomato._id), action: 'add', quantity: 1 }, { ingredientId: String(tomato._id), action: 'add', quantity: 5000 }],
      cart: [],
    });
    expect(res.status).toBe(400);
    expect(await CartEvent.countDocuments()).toBe(0);
  });

  it('rate limits per user (60 requests a minute)', async () => {
    const { cookie } = await createTestUser();
    let denied = 0;
    for (let i = 0; i < 62; i++) {
      const res = await track(cookie, { events: [], cart: [] });
      if (res.status === 429) denied += 1;
    }
    expect(denied).toBeGreaterThan(0);
    const other = await createTestUser();
    expect((await track(other.cookie, { events: [], cart: [] })).status).toBe(200); // another user is unaffected
  });
});
