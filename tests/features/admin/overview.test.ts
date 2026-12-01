import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GET as overview } from '@/app/api/admin/overview/route';
import { RECIPE_CATEGORIES } from '@/lib/constants';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const get = (cookie?: string) => callRoute(overview, { url: '/api/admin/overview', cookie });

async function seedRecipe(author: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return Recipe.create({
    title: 'Sample',
    description: 'A recipe',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
    ingredients: [{ name: 'Flour', quantity: '2 cups' }],
    steps: [{ stepNumber: 1, instruction: 'Mix.' }],
    category: 'Breakfast',
    author,
    ...overrides,
  });
}

describe('GET /api/admin/overview', () => {
  it('401 without a session and 403 for a non-admin', async () => {
    expect((await get()).status).toBe(401);
    const { cookie } = await createTestUser();
    const res = await get(cookie);
    expect(res.status).toBe(403);
    expect(res.json.message).toBe('Admin access required');
  });

  it('is zero-filled on an empty catalogue', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await get(cookie);
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.totals).toEqual({ users: 1, recipes: 0, categories: 0, posts: 0 });
    expect(d.recipesByCategory).toEqual(RECIPE_CATEGORIES.map((category) => ({ category, count: 0 })));
    expect(d.extras).toEqual({ admins: 1, blockedUsers: 0, newUsersLast7d: 1, newRecipesLast7d: 0, likes: 0 });
    expect(d.recentRecipes).toEqual([]);
    expect(d.recentUsers).toHaveLength(1);
  });

  it('counts users, recipes, categories with recipes, comments as posts, likes and recent activity', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin', name: 'Root Admin' });
    const { user: ann } = await createTestUser({ name: 'Ann' });
    const { user: bob } = await createTestUser({ name: 'Bob', blocked: true });
    const { user: old } = await createTestUser({ name: 'Old Timer' });
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    await User.collection.updateOne({ _id: old._id }, { $set: { createdAt: eightDaysAgo } });

    const stale = await seedRecipe(ann._id, { title: 'Stale Soup', category: 'Dinner' });
    await Recipe.collection.updateOne({ _id: stale._id }, { $set: { createdAt: eightDaysAgo } });
    await seedRecipe(ann._id, { title: 'Pancakes', category: 'Breakfast', likes: [bob._id, admin._id] });
    await seedRecipe(ann._id, {
      title: 'Toast',
      category: 'Breakfast',
      likes: [bob._id],
      comments: [
        { user: bob._id, text: 'one' },
        { user: admin._id, text: 'two' },
        { user: bob._id, text: 'three' },
      ],
    });
    await seedRecipe(bob._id, { title: 'Brownie', category: 'Dessert', comments: [{ user: ann._id, text: 'four' }] });
    // a legacy document without the arrays must not make $size blow up
    await Recipe.collection.insertOne({
      title: 'Legacy',
      description: 'no arrays',
      image: { url: 'https://images.pexels.com/photos/2/y.jpeg' },
      category: 'Snack',
      author: ann._id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await get(cookie);
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.totals).toEqual({ users: 4, recipes: 5, categories: 4, posts: 4 });
    expect(d.extras).toEqual({ admins: 1, blockedUsers: 1, newUsersLast7d: 3, newRecipesLast7d: 4, likes: 3 });

    // every category present, in RECIPE_CATEGORIES order, zero-filled
    expect(d.recipesByCategory.map((c: { category: string }) => c.category)).toEqual([...RECIPE_CATEGORIES]);
    expect(Object.fromEntries(d.recipesByCategory.map((c: { category: string; count: number }) => [c.category, c.count]))).toEqual({
      Breakfast: 2,
      Lunch: 0,
      Dinner: 1,
      Snack: 1,
      Dessert: 1,
      Beverage: 0,
    });
  });

  it('returns the newest 5 users and recipes in the contract shapes', async () => {
    const { cookie } = await createTestUser({ role: 'admin', name: 'Root Admin' });
    const users = [];
    for (let i = 1; i <= 6; i++) users.push((await createTestUser({ name: `Cook ${i}` })).user);
    for (let i = 1; i <= 7; i++) await seedRecipe(users[0]._id, { title: `Dish ${i}` });

    const d = (await get(cookie)).json.data;
    expect(d.recentUsers.map((u: { name: string }) => u.name)).toEqual(['Cook 6', 'Cook 5', 'Cook 4', 'Cook 3', 'Cook 2']);
    expect(d.recentUsers[3]).toMatchObject({ blocked: false, role: 'user', recipeCount: 0 });
    expect(Object.keys(d.recentUsers[0]).sort()).toEqual(
      ['blocked', 'blockedAt', 'createdAt', 'email', 'id', 'lastLoginAt', 'name', 'recipeCount', 'role'].sort()
    );
    expect(d.recentRecipes.map((r: { title: string }) => r.title)).toEqual(['Dish 7', 'Dish 6', 'Dish 5', 'Dish 4', 'Dish 3']);
    expect(d.recentRecipes[0]).toMatchObject({ authorName: 'Cook 1', authorId: String(users[0]._id), imageUrl: 'https://images.pexels.com/photos/1/x.jpeg' });
    expect(d.totals.recipes).toBe(7);
  });

  it('never exposes credentials', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    await createTestUser();
    const res = await get(cookie);
    expect(res.text).not.toMatch(/password|refreshTokenHash|tokenVersion/i);
  });
});
