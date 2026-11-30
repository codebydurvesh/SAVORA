import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));

import type { Types } from 'mongoose';
import { GET as forYou } from '@/app/api/recommendations/for-you/route';
import { GET as similar } from '@/app/api/recommendations/similar/[recipeId]/route';
import { DELETE as undo, POST as logEvents } from '@/app/api/recommendations/interactions/route';
import { Recipe } from '@/models/Recipe';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const IMG = { url: 'https://images.pexels.com/photos/1/x.jpeg' };

async function makeRecipe(author: Types.ObjectId, title: string, ingredients: string[], over: Record<string, unknown> = {}) {
  return Recipe.create({
    title,
    description: `${title} - a test recipe`,
    image: IMG,
    ingredients: ingredients.map((name) => ({ name, quantity: '1 cup' })),
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    prepTime: 10,
    cookTime: 20,
    servings: 2,
    category: 'Dinner',
    source: 'seed',
    author,
    ...over,
  });
}

async function seedCatalogue() {
  const { user: author } = await createTestUser({ email: 'chef@test.savora' });
  const a = author._id;
  const r = {
    tikka: await makeRecipe(a, 'Paneer Tikka Masala', ['Paneer', 'Tomato', 'Cream', 'Garam masala'], { cuisine: 'Indian' }),
    palak: await makeRecipe(a, 'Palak Paneer', ['Spinach', 'Paneer', 'Cream', 'Garam masala'], { cuisine: 'Indian' }),
    chana: await makeRecipe(a, 'Chana Masala', ['Chickpeas', 'Tomato', 'Onion', 'Garam masala'], { cuisine: 'Indian' }),
    chicken: await makeRecipe(a, 'Chicken Curry', ['Chicken breast', 'Onion', 'Tomato', 'Garam masala'], { cuisine: 'Indian' }),
    satay: await makeRecipe(a, 'Peanut Satay Noodles', ['Peanut butter', 'Noodles', 'Soy sauce'], { cuisine: 'Thai' }),
    penne: await makeRecipe(a, 'Penne Arrabbiata', ['Penne', 'Tomato', 'Garlic', 'Basil'], { cuisine: 'Italian' }),
    banana: await makeRecipe(a, 'Banana Bread', ['Banana', 'Flour', 'Sugar', 'Butter'], { category: 'Dessert' }),
  };
  return { author, r };
}

const ids = (json: { data: { items: { recipe: { _id: string } }[] } }) => json.data.items.map((i) => i.recipe._id);
const titles = (json: { data: { items: { recipe: { title: string } }[] } }) => json.data.items.map((i) => i.recipe.title);

describe('GET /api/recommendations/for-you', () => {
  it('serves anonymous visitors the trending preset without constraints', async () => {
    await seedCatalogue();
    const { status, json } = await callRoute(forYou, { url: '/api/recommendations/for-you?mode=explore' });
    expect(status).toBe(200);
    expect(json.data.meta).toMatchObject({ engine: 'rules', tier: 'anonymous', mode: 'trending', personalised: false });
    expect(json.data.items.length).toBeGreaterThan(0);
  });

  it('applies hard dietary constraints: vegan, peanut allergy, disliked ingredient', async () => {
    await seedCatalogue();
    const vegan = await createTestUser({ profile: { dietType: 'vegan' } });
    const res = await callRoute(forYou, { cookie: vegan.cookie, url: '/api/recommendations/for-you?limit=30' });
    expect(titles(res.json)).not.toContain('Chicken Curry');
    expect(titles(res.json)).not.toContain('Palak Paneer');
    expect(res.json.data.meta.filtered.diet).toBeGreaterThan(0);

    const allergic = await createTestUser({ profile: { allergens: ['peanuts'] } });
    const res2 = await callRoute(forYou, { cookie: allergic.cookie, url: '/api/recommendations/for-you?limit=30' });
    expect(titles(res2.json)).not.toContain('Peanut Satay Noodles');
    expect(res2.json.data.meta.filtered.allergen).toBe(1);

    const picky = await createTestUser({ profile: { dislikedIngredients: ['chickpeas'] } });
    const res3 = await callRoute(forYou, { cookie: picky.cookie, url: '/api/recommendations/for-you?limit=30' });
    expect(titles(res3.json)).not.toContain('Chana Masala');
  });

  it('intolerances are soft: still listed, with a caution chip and not counted as filtered', async () => {
    await seedCatalogue();
    const u = await createTestUser({ profile: { intolerances: ['lactose'] } });
    const res = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you?limit=30' });
    const palak = res.json.data.items.find((i: { recipe: { title: string } }) => i.recipe.title === 'Palak Paneer');
    expect(palak).toBeTruthy();
    expect(palak.cautions).toContain('contains dairy');
    expect(res.json.data.meta.filtered).toMatchObject({ allergen: 0, diet: 0, disliked: 0 });
  });

  it('cold users get onboarding picks; after likes the feed is personalised with explainable reasons', async () => {
    const { r } = await seedCatalogue();
    const u = await createTestUser({ profile: { cuisinePreferences: [] } });
    const cold = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you' });
    expect(cold.json.data.meta.tier).toBe('cold');
    expect(cold.json.data.onboarding.length).toBeGreaterThanOrEqual(3);

    const events = [r.tikka, r.chana].map((x) => ({ recipeId: String(x._id), type: 'like', source: 'taste_quiz' }));
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: { events } })).json.data.logged).toBe(2);

    const warm = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you?limit=5' });
    expect(['sparse', 'warm']).toContain(warm.json.data.meta.tier);
    expect(warm.json.data.onboarding).toBeUndefined();
    expect(ids(warm.json)).not.toContain(String(r.tikka._id)); // already liked
    expect(['Palak Paneer', 'Chicken Curry']).toContain(titles(warm.json)[0]); // closest to the two liked curries
    const top = warm.json.data.items[0];
    expect(top.reasons.length).toBeGreaterThan(0);
    const sum = Object.values(top.contributions as Record<string, number>).reduce((s, x) => s + x, 0);
    expect(sum).toBeCloseTo(top.score, 6);
    const w = Object.values(warm.json.data.meta.weights as Record<string, number>).reduce((s, x) => s + x, 0);
    expect(w).toBeCloseTo(1, 6);
  });

  it('a dismissed recipe disappears at once and comes back after undo', async () => {
    const { r } = await seedCatalogue();
    const u = await createTestUser();
    const body = { events: [{ recipeId: String(r.penne._id), type: 'dismiss', source: 'discover' }] };
    await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body });
    const hidden = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you?limit=30' });
    expect(ids(hidden.json)).not.toContain(String(r.penne._id));
    expect(hidden.json.data.meta.filtered.dismissed).toBe(1);

    const q = `/api/recommendations/interactions?recipeId=${r.penne._id}&type=dismiss`;
    const res = await callRoute(undo, { method: 'DELETE', cookie: u.cookie, url: q });
    expect(res.json.data.removed).toBe(1);
    const back = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you?limit=30' });
    expect(ids(back.json)).toContain(String(r.penne._id));
  });

  it('pantry mode ranks recipes by what the user already has', async () => {
    const { r } = await seedCatalogue();
    const u = await createTestUser();
    const { PantryItem } = await import('@/models/PantryItem');
    await PantryItem.create([
      { user: u.user._id, name: 'Banana', quantity: 3, unit: 'piece', expiresAt: new Date(Date.now() + 86_400_000) },
      { user: u.user._id, name: 'Flour', quantity: 500, unit: 'g', expiresAt: new Date(Date.now() + 30 * 86_400_000) },
      { user: u.user._id, name: 'Sugar', quantity: 500, unit: 'g', expiresAt: new Date(Date.now() + 90 * 86_400_000) },
      { user: u.user._id, name: 'Butter', quantity: 200, unit: 'g', expiresAt: new Date(Date.now() + 10 * 86_400_000) },
    ]);
    const res = await callRoute(forYou, { cookie: u.cookie, url: '/api/recommendations/for-you?mode=pantry&limit=5' });
    expect(res.json.data.meta.pantryItems).toBe(4);
    expect(res.json.data.items[0].recipe._id).toBe(String(r.banana._id));
    expect(res.json.data.items[0].pantry.coverage).toBe(1);
    expect(res.json.data.items[0].reasons[0].kind).toBe('pantry');
  });

  it('rejects an invalid query', async () => {
    const res = await callRoute(forYou, { url: '/api/recommendations/for-you?limit=999' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/recommendations/similar/[recipeId]', () => {
  it('returns related recipes with reasons, never the seed itself', async () => {
    const { r } = await seedCatalogue();
    const res = await callRoute(similar, { url: '/api/recommendations/similar/x', params: { recipeId: String(r.tikka._id) } });
    expect(res.status).toBe(200);
    expect(ids(res.json)).not.toContain(String(r.tikka._id));
    expect(titles(res.json)[0]).toBe('Palak Paneer');
    expect(res.json.data.items[0].reasons.length).toBeGreaterThan(0);
  });

  it('applies the logged-in user constraints and the variant rules', async () => {
    const { author, r } = await seedCatalogue();
    await makeRecipe(author._id, 'Vegan Paneer Tikka', ['Tofu', 'Tomato', 'Garam masala'], { variantOf: r.tikka._id });
    const u = await createTestUser({ profile: { dietType: 'vegetarian' } });
    const res = await callRoute(similar, { cookie: u.cookie, url: '/api/recommendations/similar/x', params: { recipeId: String(r.tikka._id) } });
    expect(titles(res.json)).not.toContain('Chicken Curry');
    expect(titles(res.json)).not.toContain('Vegan Paneer Tikka');
  });

  it('serves a recipe created after the cached model was built (stale-cache miss -> rebuild), but still 404s unknown ids', async () => {
    const { author, r } = await seedCatalogue();
    process.env.RECS_MODEL_TTL_MS = '600000';
    try {
      await callRoute(forYou, { url: '/api/recommendations/for-you' }); // builds and caches the model
      const fresh = await makeRecipe(author._id, 'Brand New Paneer Wrap', ['Paneer', 'Tomato', 'Garam masala'], { cuisine: 'Indian' });
      const res = await callRoute(similar, { url: '/api/recommendations/similar/x', params: { recipeId: String(fresh._id) } });
      expect(res.status).toBe(200);
      expect(titles(res.json)).toContain('Paneer Tikka Masala');
      expect((await callRoute(similar, { params: { recipeId: '5eed00000000000000000099' } })).status).toBe(404);
      expect(r.tikka._id).toBeTruthy();
    } finally {
      delete process.env.RECS_MODEL_TTL_MS;
    }
  });

  it('400 for a malformed id and 404 for an unknown recipe', async () => {
    await seedCatalogue();
    expect((await callRoute(similar, { params: { recipeId: 'nope' } })).status).toBe(400);
    expect((await callRoute(similar, { params: { recipeId: '5eed00000000000000000099' } })).status).toBe(404);
  });
});

describe('POST/DELETE /api/recommendations/interactions', () => {
  it('requires authentication and validates input', async () => {
    const { r } = await seedCatalogue();
    const body = { events: [{ recipeId: String(r.tikka._id), type: 'view' }] };
    expect((await callRoute(logEvents, { method: 'POST', body })).status).toBe(401);
    const u = await createTestUser();
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: { events: [] } })).status).toBe(400);
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: { events: [{ recipeId: 'x', type: 'view' }] } })).status).toBe(400);
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: { events: [{ recipeId: String(r.tikka._id), type: 'bogus' }] } })).status).toBe(400);
  });

  it('dedupes repeated views, skips unknown recipes, and keeps separate cook/like types', async () => {
    const { r } = await seedCatalogue();
    const u = await createTestUser();
    const view = { events: [{ recipeId: String(r.tikka._id), type: 'view', dwellMs: 5000 }] };
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: view })).json.data).toEqual({ logged: 1, skipped: 0 });
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: view })).json.data).toEqual({ logged: 0, skipped: 1 });
    const mixed = {
      events: [
        { recipeId: String(r.tikka._id), type: 'cook', source: 'detail' },
        { recipeId: String(r.tikka._id), type: 'cook', source: 'cook_mode' },
        { recipeId: '5eed00000000000000000099', type: 'like' },
      ],
    };
    expect((await callRoute(logEvents, { method: 'POST', cookie: u.cookie, body: mixed })).json.data).toEqual({ logged: 1, skipped: 2 });
    expect(await RecipeInteraction.countDocuments({ user: u.user._id })).toBe(2);
  });
});
