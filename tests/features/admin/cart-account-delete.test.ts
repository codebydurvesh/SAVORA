import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/cloudinary', () => ({
  uploadImage: vi.fn(async () => ({ url: 'https://res.cloudinary.com/demo/image/upload/x.png', publicId: 'x' })),
  deleteImage: vi.fn(async () => undefined),
}));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { Types } from 'mongoose';
import { POST } from '@/app/api/cart/track/route';
import { deleteUserData } from '@/lib/security/account-delete';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { Ingredient } from '@/models/Ingredient';
import { User } from '@/models/User';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

describe('deleting a user removes their cart data', () => {
  it('drops that user`s CartEvents and CartSnapshot (and only theirs)', async () => {
    const tomato = await Ingredient.create({ name: 'Tomatoes', image: { url: 'https://img.test/t.jpg' }, category: 'Vegetables', unit: 'kg', pricePerUnit: 40 });
    const doomed = await createTestUser();
    const keeper = await createTestUser();
    const body = { events: [{ ingredientId: String(tomato._id), action: 'add', quantity: 2 }], cart: [{ ingredientId: String(tomato._id), quantity: 2 }] };
    // written through the real route, so the shape is exactly what production stores
    expect((await callRoute(POST, { method: 'POST', url: '/api/cart/track', body, cookie: doomed.cookie })).status).toBe(200);
    expect((await callRoute(POST, { method: 'POST', url: '/api/cart/track', body, cookie: keeper.cookie })).status).toBe(200);
    expect(await CartEvent.countDocuments({ user: doomed.user._id })).toBe(1);
    expect(await CartSnapshot.countDocuments({ user: doomed.user._id })).toBe(1);

    const summary = await deleteUserData(String(doomed.user._id));

    expect(summary.collections.CartEvent).toBe(1);
    expect(summary.collections.CartSnapshot).toBe(1);
    expect(await CartEvent.countDocuments({ user: doomed.user._id })).toBe(0);
    expect(await CartSnapshot.countDocuments({ user: doomed.user._id })).toBe(0);
    expect(await User.countDocuments({ _id: doomed.user._id })).toBe(0);
    // the other shopper is untouched
    expect(await CartEvent.countDocuments({ user: keeper.user._id })).toBe(1);
    expect(await CartSnapshot.countDocuments({ user: keeper.user._id })).toBe(1);
  });

  it('works when the user has no cart data at all', async () => {
    const { user } = await createTestUser();
    const summary = await deleteUserData(String(user._id));
    expect(summary.collections.CartEvent ?? 0).toBe(0);
    expect(await User.countDocuments({ _id: user._id })).toBe(0);
    expect(await CartEvent.countDocuments({ user: new Types.ObjectId() })).toBe(0);
  });
});
