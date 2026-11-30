/** "I cooked this" (FIFO deduction) over the real route + in-memory MongoDB. */
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 99 })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { enrichRecipe } from '@/lib/food';
import { PantryItem } from '@/models/PantryItem';
import { Recipe } from '@/models/Recipe';
import { addDays, endOfDayIST } from '@/features/pantry/lib/freshness';
import * as cookRoute from '@/app/api/pantry/cook/route';
import * as analyticsRoute from '@/app/api/pantry/analytics/route';
import { callRoute, createTestUser, setupTestDB } from '../../../helpers';

setupTestDB();

async function recipeWith(author: Types.ObjectId, ingredients: { name: string; quantity: string }[]) {
  const e = enrichRecipe({ ingredients, servings: 2 });
  return Recipe.create({
    title: 'Paneer Bhurji',
    description: 'Scrambled paneer',
    image: { url: 'https://images.pexels.com/photos/1.jpeg' },
    ingredients: e.ingredients,
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    servings: 2,
    author,
    source: 'seed',
  });
}

const stock = (user: Types.ObjectId, name: string, qty: number, daysLeft: number) =>
  PantryItem.create({
    user,
    name,
    quantity: qty,
    unit: 'g',
    unitGrams: 1,
    location: 'fridge',
    price: 100,
    expiresAt: endOfDayIST(addDays(new Date(), daysLeft)),
  });

describe('POST /api/pantry/cook', () => {
  it('requires a session and a valid body', async () => {
    expect((await callRoute(cookRoute.POST, { method: 'POST', body: {} })).status).toBe(401);
    const auth = await createTestUser();
    expect((await callRoute(cookRoute.POST, { method: 'POST', cookie: auth.cookie, body: { recipeId: 'nope' } })).status).toBe(400);
    expect((await callRoute(cookRoute.POST, { method: 'POST', cookie: auth.cookie, body: { recipeId: new Types.ObjectId().toString() } })).status).toBe(404);
    expect((await callRoute(cookRoute.POST, { method: 'POST', cookie: auth.cookie, body: { recipeId: new Types.ObjectId().toString(), extra: 1 } })).status).toBe(400);
  });

  it('dryRun previews without touching the pantry; the real run consumes first-expiring stock and splits partials', async () => {
    const auth = await createTestUser();
    const recipe = await recipeWith(auth.user._id, [{ name: 'Paneer', quantity: '250 g' }, { name: 'Salt', quantity: 'to taste' }]);
    const early = await stock(auth.user._id, 'Paneer', 100, 1);
    const late = await stock(auth.user._id, 'Paneer', 300, 8);
    const body = { recipeId: String(recipe._id) };

    const preview = await callRoute(cookRoute.POST, { method: 'POST', cookie: auth.cookie, body: { ...body, dryRun: true } });
    expect(preview.status).toBe(200);
    expect(preview.json.data.dryRun).toBe(true);
    expect(preview.json.data.deductions.map((d: { itemId: string; quantity: number }) => [d.itemId, d.quantity])).toEqual([
      [String(early._id), 100],
      [String(late._id), 150],
    ]);
    expect(await PantryItem.countDocuments({ user: auth.user._id })).toBe(2);
    expect((await PantryItem.findById(late._id))?.quantity).toBe(300);

    const done = await callRoute(cookRoute.POST, { method: 'POST', cookie: auth.cookie, body });
    expect(done.status).toBe(200);
    expect(done.json.data.applied).toHaveLength(2);
    expect(done.json.data.applied[0]).toMatchObject({ itemName: 'Paneer', quantity: 100, rescued: true });
    expect((await PantryItem.findById(early._id))?.status).toBe('consumed');
    const remaining = await PantryItem.findById(late._id);
    expect(remaining).toMatchObject({ status: 'active', quantity: 150 });
    const consumed = await PantryItem.find({ user: auth.user._id, status: 'consumed' });
    expect(consumed).toHaveLength(2); // the used-up batch + the split-off part of the other

    // it shows up in the analytics (rescued value counted)
    const a = await callRoute(analyticsRoute.GET, { url: '/api/pantry/analytics', cookie: auth.cookie });
    expect(a.json.data.totals.consumed.count).toBe(2);
    expect(a.json.data.rescuedCount).toBe(1);
  });

  it("cannot deduct from another user's pantry", async () => {
    const owner = await createTestUser();
    const other = await createTestUser();
    const recipe = await recipeWith(owner.user._id, [{ name: 'Paneer', quantity: '100 g' }]);
    const theirs = await stock(owner.user._id, 'Paneer', 300, 2);
    const r = await callRoute(cookRoute.POST, { method: 'POST', cookie: other.cookie, body: { recipeId: String(recipe._id) } });
    expect(r.status).toBe(200);
    expect(r.json.data.deductions).toEqual([]);
    expect((await PantryItem.findById(theirs._id))?.quantity).toBe(300);
  });
});
