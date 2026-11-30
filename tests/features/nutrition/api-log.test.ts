import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async (rule: { limit: number }) => ({ allowed: true, remaining: rule.limit })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { GET as getDay, POST as addEntry } from '@/app/api/nutrition/log/route';
import { DELETE as deleteEntry, PATCH as patchEntry } from '@/app/api/nutrition/log/[id]/route';
import { GET as getRange } from '@/app/api/nutrition/log/range/route';
import { analyzeRecipe } from '@/features/nutrition/lib/analyzer';
import { findFood } from '@/lib/food';
import { NutritionLog } from '@/models/NutritionLog';
import { Recipe } from '@/models/Recipe';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';
import { dayOffset, makeRecipe } from './helpers';

setupTestDB();

const post = (cookie: string, body: unknown) => callRoute(addEntry, { method: 'POST', cookie, body });

describe('POST /api/nutrition/log', () => {
  it('requires auth', async () => {
    expect((await callRoute(addEntry, { method: 'POST', body: {} })).status).toBe(401);
    expect((await callRoute(getDay, { url: '/api/nutrition/log?date=2026-01-01' })).status).toBe(401);
  });

  it('logs a recipe: snapshot basis = analyzer per-serving, nutrients = basis x servings', async () => {
    const { user, cookie } = await createTestUser();
    const r = await makeRecipe(user._id);
    const res = await post(cookie, { source: 'recipe', date: dayOffset(0), meal: 'lunch', recipeId: String(r._id), servings: 1.5 });
    expect(res.status).toBe(201);
    const pure = analyzeRecipe({ ingredients: r.ingredients, servings: r.servings, category: r.category });
    expect(res.json.data.nutrients.calories).toBeCloseTo(pure.perServing.calories * 1.5, 0);
    expect(res.json.data.name).toBe('Test Dal');
    const doc = await NutritionLog.findById(res.json.data._id).lean();
    expect(doc?.basis.calories).toBeCloseTo(pure.perServing.calories, 1);
    expect(doc?.portion).toEqual({ amount: 1.5, unit: 'serving' });
    expect(doc?.recipe?.toString()).toBe(String(r._id));
  });

  it('logs a food by grams (derived from the food database at runtime) and custom entries', async () => {
    const { cookie } = await createTestUser();
    const food = await post(cookie, { source: 'food', date: dayOffset(0), meal: 'snack', foodId: 'paneer', grams: 50 });
    expect(food.status).toBe(201);
    expect(food.json.data.nutrients.calories).toBeCloseTo(findFood('paneer')!.per100g.calories * 0.5, 1);
    expect((await post(cookie, { source: 'food', date: dayOffset(0), meal: 'snack', foodId: 'no-such-food', grams: 50 })).status).toBe(404);

    const custom = await post(cookie, { source: 'custom', date: dayOffset(0), meal: 'dinner', name: 'Biryani', servings: 2, nutrients: { calories: 400, protein: 12 } });
    expect(custom.status).toBe(201);
    expect(custom.json.data.nutrients).toMatchObject({ calories: 800, protein: 24, carbs: 0 });
  });

  it("accepts a messy custom name through the shield (apostrophe, double dash, ampersand)", async () => {
    const { cookie } = await createTestUser();
    const res = await post(cookie, { source: 'custom', date: dayOffset(0), meal: 'dinner', name: "Mom's dal -- extra ghee & jeera", nutrients: { calories: 350 } });
    expect(res.status).toBe(201);
    expect(res.json.data.name).toBe("Mom's dal -- extra ghee & jeera");
  });

  it('validates dates, bounds and the discriminated union', async () => {
    const { cookie } = await createTestUser();
    const base = { source: 'custom', meal: 'lunch', name: 'x', nutrients: { calories: 100 } };
    expect((await post(cookie, { ...base, date: '2026-02-30' })).status).toBe(400);
    expect((await post(cookie, { ...base, date: 'yesterday' })).status).toBe(400);
    expect((await post(cookie, { ...base, date: '2999-01-01' })).status).toBe(400);
    expect((await post(cookie, { ...base, date: dayOffset(0), nutrients: { calories: 99999 } })).status).toBe(400);
    expect((await post(cookie, { ...base, date: dayOffset(0), meal: 'brunch' })).status).toBe(400);
    expect((await post(cookie, { source: 'recipe', date: dayOffset(0), meal: 'lunch', recipeId: 'bad' })).status).toBe(400);
    expect((await post(cookie, { source: 'recipe', date: dayOffset(0), meal: 'lunch', recipeId: '64b64b64b64b64b64b64b64b' })).status).toBe(404);
  });

  it('caps entries per day at 60 (409)', async () => {
    const { user, cookie } = await createTestUser();
    const date = dayOffset(0);
    await NutritionLog.insertMany(
      Array.from({ length: 60 }, () => ({ user: user._id, date, meal: 'snack', source: 'custom', name: 'x', portion: { amount: 1, unit: 'serving' }, basis: { calories: 10 }, nutrients: { calories: 10 } }))
    );
    expect((await post(cookie, { source: 'custom', date, meal: 'snack', name: 'one more', nutrients: { calories: 10 } })).status).toBe(409);
  });
});

describe('GET /api/nutrition/log (one day)', () => {
  it('returns entries, totals, per-meal totals and the user targets (defaults when unset)', async () => {
    const { cookie } = await createTestUser();
    const date = dayOffset(0);
    await post(cookie, { source: 'custom', date, meal: 'breakfast', name: 'A', nutrients: { calories: 300, protein: 10 } });
    await post(cookie, { source: 'custom', date, meal: 'dinner', name: 'B', nutrients: { calories: 500, protein: 20 } });
    await post(cookie, { source: 'custom', date: dayOffset(1), meal: 'dinner', name: 'other day', nutrients: { calories: 999 } });
    const res = await callRoute(getDay, { cookie, url: `/api/nutrition/log?date=${date}` });
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.entries).toHaveLength(2);
    expect(d.totals).toMatchObject({ calories: 800, protein: 30 });
    expect(d.byMeal.breakfast.calories).toBe(300);
    expect(d.byMeal.lunch.calories).toBe(0);
    expect(d.targets).toMatchObject({ calories: 2000, isDefault: true });
    expect((await callRoute(getDay, { cookie, url: '/api/nutrition/log' })).status).toBe(400);
  });

  it('uses the saved profile targets', async () => {
    const { cookie } = await createTestUser({ profile: { dailyCalorieTarget: 1900, macroTargets: { proteinG: 95, carbsG: 240, fatG: 55 } } });
    const res = await callRoute(getDay, { cookie, url: `/api/nutrition/log?date=${dayOffset(0)}` });
    expect(res.json.data.targets).toEqual({ calories: 1900, proteinG: 95, carbsG: 240, fatG: 55, isDefault: false });
  });
});

describe('PATCH / DELETE /api/nutrition/log/:id', () => {
  it('recomputes nutrients from the stored basis; the history ignores later recipe edits', async () => {
    const { user, cookie } = await createTestUser();
    const r = await makeRecipe(user._id);
    const created = await post(cookie, { source: 'recipe', date: dayOffset(0), meal: 'lunch', recipeId: String(r._id), servings: 1 });
    const id = created.json.data._id;
    const kcal1 = created.json.data.nutrients.calories;

    await Recipe.updateOne({ _id: r._id }, { $set: { ingredients: [{ name: 'Sugar', quantity: '500 g' }] } });
    const res = await callRoute(patchEntry, { method: 'PATCH', cookie, params: { id }, body: { amount: 2, meal: 'dinner' } });
    expect(res.status).toBe(200);
    expect(res.json.data.portion.amount).toBe(2);
    expect(res.json.data.meal).toBe('dinner');
    expect(res.json.data.nutrients.calories).toBeCloseTo(kcal1 * 2, 0); // still the ORIGINAL snapshot
    expect((await callRoute(patchEntry, { method: 'PATCH', cookie, params: { id }, body: { amount: 21 } })).status).toBe(400);
    expect((await callRoute(patchEntry, { method: 'PATCH', cookie, params: { id }, body: {} })).status).toBe(400);
  });

  it("other users cannot touch someone else's entry (404), the owner can delete it", async () => {
    const owner = await createTestUser();
    const other = await createTestUser();
    const created = await post(owner.cookie, { source: 'custom', date: dayOffset(0), meal: 'lunch', name: 'x', nutrients: { calories: 100 } });
    const id = created.json.data._id;
    expect((await callRoute(patchEntry, { method: 'PATCH', cookie: other.cookie, params: { id }, body: { amount: 2 } })).status).toBe(404);
    expect((await callRoute(deleteEntry, { method: 'DELETE', cookie: other.cookie, params: { id } })).status).toBe(404);
    expect(await NutritionLog.countDocuments({})).toBe(1);
    expect((await callRoute(deleteEntry, { method: 'DELETE', cookie: owner.cookie, params: { id } })).status).toBe(200);
    expect(await NutritionLog.countDocuments({})).toBe(0);
    expect((await callRoute(deleteEntry, { method: 'DELETE', cookie: owner.cookie, params: { id: 'bad' } })).status).toBe(404);
  });
});

describe('GET /api/nutrition/log/range', () => {
  it('zero-fills the window and returns stats (streak, adherence, averages)', async () => {
    const { cookie } = await createTestUser({ profile: { dailyCalorieTarget: 2000, macroTargets: { proteinG: 100, carbsG: 250, fatG: 67 } } });
    const end = dayOffset(0);
    await post(cookie, { source: 'custom', date: end, meal: 'lunch', name: 'a', nutrients: { calories: 2000 } });
    await post(cookie, { source: 'custom', date: dayOffset(1), meal: 'lunch', name: 'b', nutrients: { calories: 2100 } });
    await post(cookie, { source: 'custom', date: dayOffset(3), meal: 'lunch', name: 'c', nutrients: { calories: 3000 } });
    const res = await callRoute(getRange, { cookie, url: `/api/nutrition/log/range?days=7&end=${end}` });
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.days).toHaveLength(7);
    expect(d.days[6].date).toBe(end);
    expect(d.days.filter((x: { logged: boolean }) => x.logged)).toHaveLength(3);
    expect(d.stats).toMatchObject({ loggedDays: 3, streak: 2, adherencePct: 67, days: 7 });
    expect(d.stats.avgCalories).toBe(Math.round(7100 / 3));
    expect(d.targets.calories).toBe(2000);
    expect(d.days[6].sma7).toBe(Math.round((3000 + 2100 + 2000) / 3));
  });

  it('validates days and end; only the caller data is returned', async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    await post(b.cookie, { source: 'custom', date: dayOffset(0), meal: 'lunch', name: 'b', nutrients: { calories: 700 } });
    const res = await callRoute(getRange, { cookie: a.cookie, url: `/api/nutrition/log/range?days=7&end=${dayOffset(0)}` });
    expect(res.json.data.stats.loggedDays).toBe(0);
    expect((await callRoute(getRange, { cookie: a.cookie, url: `/api/nutrition/log/range?days=8&end=${dayOffset(0)}` })).status).toBe(400);
    expect((await callRoute(getRange, { cookie: a.cookie, url: '/api/nutrition/log/range?days=7' })).status).toBe(400);
    expect((await callRoute(getRange, { url: `/api/nutrition/log/range?days=7&end=${dayOffset(0)}` })).status).toBe(401);
  });
});
