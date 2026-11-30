import { describe, expect, it, vi } from 'vitest';

// The recipes route imports these; keep the test hermetic.
vi.mock('@/lib/cloudinary', () => ({ uploadImage: vi.fn(), deleteImage: vi.fn() }));
vi.mock('@/lib/food', () => ({ enrichRecipe: vi.fn() }));

import { Types } from 'mongoose';
import { POST as toggleFavorite } from '@/app/api/auth/favorites/[recipeId]/route';
import { GET as me } from '@/app/api/auth/me/route';
import { GET as listRecipes } from '@/app/api/recipes/route';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { callRoute, createTestUser, setupTestDB } from '../helpers';

setupTestDB();

async function makeRecipe(authorId: Types.ObjectId, title = 'Fav Recipe') {
  return Recipe.create({
    title,
    description: 'desc',
    image: { url: 'https://example.com/x.jpg' },
    ingredients: [{ name: 'Rice', quantity: '1 cup' }],
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    author: authorId,
  });
}

describe('POST /api/auth/favorites/:recipeId', () => {
  it('adds, then removes, a favorite (toggle)', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await makeRecipe(user._id);
    const params = { recipeId: String(recipe._id) };

    const added = await callRoute(toggleFavorite, { method: 'POST', cookie, params });
    expect(added.status).toBe(200);
    expect(added.json.message).toBe('Added to favorites');
    expect(added.json.data.favorites).toEqual([String(recipe._id)]);

    const removed = await callRoute(toggleFavorite, { method: 'POST', cookie, params });
    expect(removed.json.message).toBe('Removed from favorites');
    expect(removed.json.data.favorites).toEqual([]);
    expect((await User.findById(user._id))?.favorites).toHaveLength(0);
  });

  it('never stores the same recipe twice', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await makeRecipe(user._id);
    const params = { recipeId: String(recipe._id) };
    await Promise.all([
      callRoute(toggleFavorite, { method: 'POST', cookie, params }),
      callRoute(toggleFavorite, { method: 'POST', cookie, params }),
    ]);
    const favs = (await User.findById(user._id))?.favorites ?? [];
    expect(favs.length).toBeLessThanOrEqual(1);
  });

  it('shows up in /api/auth/me as plain id strings', async () => {
    const { user, cookie } = await createTestUser();
    const a = await makeRecipe(user._id, 'A');
    const b = await makeRecipe(user._id, 'B');
    await callRoute(toggleFavorite, { method: 'POST', cookie, params: { recipeId: String(a._id) } });
    await callRoute(toggleFavorite, { method: 'POST', cookie, params: { recipeId: String(b._id) } });

    const res = await callRoute(me, { cookie });
    expect(res.json.data.user.favorites).toEqual([String(a._id), String(b._id)]);
    expect(typeof res.json.data.user.favorites[0]).toBe('string');
  });

  it('can be resolved to full recipes with GET /api/recipes?ids=', async () => {
    const { user, cookie } = await createTestUser();
    const a = await makeRecipe(user._id, 'A');
    await makeRecipe(user._id, 'B');
    await callRoute(toggleFavorite, { method: 'POST', cookie, params: { recipeId: String(a._id) } });
    const me1 = await callRoute(me, { cookie });
    const ids = me1.json.data.user.favorites.join(',');
    const list = await callRoute(listRecipes, { url: `/api/recipes?ids=${ids}` });
    expect(list.json.data.recipes.map((r: { title: string }) => r.title)).toEqual(['A']);
  });

  it('requires authentication', async () => {
    const res = await callRoute(toggleFavorite, { method: 'POST', params: { recipeId: String(new Types.ObjectId()) } });
    expect(res.status).toBe(401);
  });

  it('validates the recipe id and that the recipe exists', async () => {
    const { cookie } = await createTestUser();
    const bad = await callRoute(toggleFavorite, { method: 'POST', cookie, params: { recipeId: 'nope' } });
    expect(bad.status).toBe(400);
    const missing = await callRoute(toggleFavorite, {
      method: 'POST',
      cookie,
      params: { recipeId: String(new Types.ObjectId()) },
    });
    expect(missing.status).toBe(404);
  });
});
