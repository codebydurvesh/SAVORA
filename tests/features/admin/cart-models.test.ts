import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { CART_EVENT_TTL_SECONDS, CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { setupTestDB } from '../../helpers';

setupTestDB();

const base = () => ({
  user: new Types.ObjectId(),
  ingredient: new Types.ObjectId(),
  name: 'Tomatoes',
  category: 'Vegetables',
  imageUrl: 'https://img.test/t.jpg',
  action: 'add' as const,
  quantity: 2,
  unitPrice: 40,
});

describe('CartEvent', () => {
  it('declares one TTL index on createdAt (180 days) plus {action, createdAt} - no conflicting duplicate', async () => {
    await CartEvent.syncIndexes(); // throws on an IndexOptionsConflict
    const indexes = await CartEvent.collection.indexes();
    const onCreatedAt = indexes.filter((i) => Object.keys(i.key).join() === 'createdAt');
    expect(onCreatedAt).toHaveLength(1);
    expect(onCreatedAt[0].expireAfterSeconds).toBe(CART_EVENT_TTL_SECONDS);
    expect(CART_EVENT_TTL_SECONDS).toBe(180 * 86_400);
    expect(indexes.some((i) => JSON.stringify(i.key) === JSON.stringify({ action: 1, createdAt: -1 }))).toBe(true);
    expect(indexes.some((i) => JSON.stringify(i.key) === JSON.stringify({ user: 1 }))).toBe(true);
  });

  it('keeps an explicit (back-dated) createdAt through create and insertMany, and defaults to now', async () => {
    const old = new Date(Date.now() - 20 * 86_400_000);
    await CartEvent.insertMany([{ ...base(), createdAt: old }]);
    await CartEvent.create({ ...base(), createdAt: old });
    for (const e of await CartEvent.find().lean()) expect(e.createdAt.getTime()).toBe(old.getTime());

    const fresh = await CartEvent.create(base());
    expect(Date.now() - fresh.createdAt.getTime()).toBeLessThan(10_000);
  });

  it('rejects bad quantities and actions', async () => {
    for (const bad of [{ quantity: 0 }, { quantity: 1000 }, { quantity: 1.5 }, { action: 'steal' }, { unitPrice: -1 }]) {
      await expect(CartEvent.create({ ...base(), ...bad }), JSON.stringify(bad)).rejects.toThrow();
    }
  });
});

describe('CartSnapshot', () => {
  it('has one document per user', async () => {
    await CartSnapshot.syncIndexes();
    const user = new Types.ObjectId();
    await CartSnapshot.create({ user, items: [], itemCount: 0, subtotal: 0, total: 0 });
    await expect(CartSnapshot.create({ user, items: [], itemCount: 0, subtotal: 0, total: 0 })).rejects.toThrow(/duplicate key/i);
  });
});
