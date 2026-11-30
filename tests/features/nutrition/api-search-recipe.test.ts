import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async (rule: { limit: number }) => ({ allowed: true, remaining: rule.limit })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { GET as getRecipeNutrition } from '@/app/api/nutrition/recipe/[id]/route';
import { GET as search } from '@/app/api/nutrition/search/route';
import { analyzeRecipe } from '@/features/nutrition/lib/analyzer';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';
import { makeRecipe } from './helpers';

setupTestDB();

describe('GET /api/nutrition/recipe/:id', () => {
  it('returns the analysis equal to the pure analyzer (card / detail / log parity)', async () => {
    const { user } = await createTestUser();
    const r = await makeRecipe(user._id);
    const res = await callRoute(getRecipeNutrition, { url: `/api/nutrition/recipe/${r._id}`, params: { id: String(r._id) } });
    expect(res.status).toBe(200);
    const d = res.json.data;
    const pure = analyzeRecipe({ ingredients: r.ingredients, servings: r.servings, category: r.category });
    expect(d.perServing).toEqual(pure.perServing);
    expect(d.nutriScore?.grade).toBe(pure.nutriScore?.grade);
    expect(d.label).toEqual(pure.label);
    expect(d.recipe).toMatchObject({ title: 'Test Dal', servings: 2 });
    expect(d.meta.engine).toBe('rules');
  });

  it('scales with ?servings= (per-serving values shrink as servings grow)', async () => {
    const { user } = await createTestUser();
    const r = await makeRecipe(user._id);
    const one = await callRoute(getRecipeNutrition, { url: `/api/nutrition/recipe/${r._id}?servings=1`, params: { id: String(r._id) } });
    const four = await callRoute(getRecipeNutrition, { url: `/api/nutrition/recipe/${r._id}?servings=4`, params: { id: String(r._id) } });
    expect(one.json.data.perServing.calories).toBeGreaterThan(four.json.data.perServing.calories * 3.9);
    expect((await callRoute(getRecipeNutrition, { url: `/api/nutrition/recipe/${r._id}?servings=0`, params: { id: String(r._id) } })).status).toBe(400);
  });

  it('400 for a malformed id, 404 for an unknown one', async () => {
    expect((await callRoute(getRecipeNutrition, { url: '/api/nutrition/recipe/zzz', params: { id: 'zzz' } })).status).toBe(400);
    expect((await callRoute(getRecipeNutrition, { url: '/api/nutrition/recipe/x', params: { id: '64b64b64b64b64b64b64b64b' } })).status).toBe(404);
  });
});

describe('GET /api/nutrition/search', () => {
  it('returns foods from the knowledge base and recipes by title', async () => {
    const { user } = await createTestUser();
    await makeRecipe(user._id, { title: 'Paneer Wrap' });
    const res = await callRoute(search, { url: '/api/nutrition/search?q=paneer' });
    expect(res.status).toBe(200);
    expect(res.json.data.foods.some((f: { id: string }) => f.id === 'paneer')).toBe(true);
    expect(res.json.data.foods[0].per100g.calories).toBeGreaterThan(0);
    expect(res.json.data.recipes.map((r: { title: string }) => r.title)).toEqual(['Paneer Wrap']);
  });

  it('treats regex metacharacters literally (no regex injection)', async () => {
    const { user } = await createTestUser();
    await makeRecipe(user._id, { title: 'Plain Dal' });
    const res = await callRoute(search, { url: `/api/nutrition/search?q=${encodeURIComponent('.*')}` });
    expect(res.status).toBe(200);
    expect(res.json.data.recipes).toEqual([]);
    expect((await callRoute(search, { url: `/api/nutrition/search?q=${encodeURIComponent('(a+)+$')}` })).status).toBe(200);
  });

  it('validates the query', async () => {
    expect((await callRoute(search, { url: '/api/nutrition/search' })).status).toBe(400);
    expect((await callRoute(search, { url: `/api/nutrition/search?q=${'x'.repeat(61)}` })).status).toBe(400);
  });
});
