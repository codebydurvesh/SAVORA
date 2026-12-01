import { beforeEach, describe, expect, it, vi } from 'vitest';

// Never touch Cloudinary or depend on the (separately owned) food knowledge base in these tests.
vi.mock('@/lib/cloudinary', () => ({
  uploadImage: vi.fn(async () => ({
    url: 'https://res.cloudinary.com/demo/image/upload/savora/test-dal.png',
    publicId: 'savora/test-dal',
  })),
  deleteImage: vi.fn(async () => undefined),
}));

vi.mock('@/lib/food', () => {
  const zero = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
  return {
    enrichRecipe: vi.fn((r: { ingredients: { name: string; quantity: string }[]; servings: number }) => ({
      ingredients: r.ingredients.map((i) => ({ ...i, amount: 1, unit: 'cup', grams: 100, foodId: 'test-food' })),
      nutrition: {
        perServing: { ...zero, calories: 250, protein: 12 },
        total: { ...zero, calories: 500, protein: 24 },
        coverage: 1,
        computedAt: new Date(),
      },
      allergens: ['milk'],
      dietTags: ['vegetarian'],
      estimatedCost: { total: 40, perServing: 20, currency: 'INR' },
    })),
  };
});

import { Types } from 'mongoose';
import { GET as listRecipes, POST as createRecipe } from '@/app/api/recipes/route';
import { DELETE as deleteRecipe, GET as getRecipe } from '@/app/api/recipes/[id]/route';
import { POST as likeRecipe } from '@/app/api/recipes/[id]/like/route';
import { POST as commentRecipe } from '@/app/api/recipes/[id]/comment/route';
import { deleteImage, uploadImage } from '@/lib/cloudinary';
import { enrichRecipe } from '@/lib/food';
import { Recipe } from '@/models/Recipe';
import { SecurityEvent } from '@/models/SecurityEvent';
import { callRoute, createTestUser, makeImageFile, makeRecipeForm, setupTestDB } from '../helpers';

setupTestDB();

beforeEach(() => {
  vi.mocked(uploadImage).mockClear();
  vi.mocked(deleteImage).mockClear();
  vi.mocked(enrichRecipe).mockClear();
});

async function seedRecipe(authorId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return Recipe.create({
    title: 'Sample Pancakes',
    description: 'Fluffy pancakes',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg', publicId: 'sample-pancakes' },
    ingredients: [{ name: 'Flour', quantity: '2 cups' }],
    steps: [{ stepNumber: 1, instruction: 'Mix.' }],
    category: 'Breakfast',
    dietType: 'Balanced',
    servings: 2,
    author: authorId,
    ...overrides,
  });
}

describe('GET /api/recipes', () => {
  it('lists recipes with pagination and populated author, newest first', async () => {
    const { user } = await createTestUser({ name: 'Chef Anna' });
    for (let i = 1; i <= 5; i++) await seedRecipe(user._id, { title: `Recipe ${i}` });

    const res = await callRoute(listRecipes, { url: '/api/recipes?limit=2&page=1' });
    expect(res.status).toBe(200);
    expect(res.json.data.recipes).toHaveLength(2);
    expect(res.json.data.pagination).toEqual({ page: 1, limit: 2, total: 5, pages: 3 });
    expect(res.json.data.recipes[0].title).toBe('Recipe 5');
    expect(res.json.data.recipes[0].author).toMatchObject({ name: 'Chef Anna' });

    const page3 = await callRoute(listRecipes, { url: '/api/recipes?limit=2&page=3' });
    expect(page3.json.data.recipes).toHaveLength(1);
  });

  it('keeps the fields the card badges need in the list response', async () => {
    const { user } = await createTestUser();
    await seedRecipe(user._id, {
      source: 'ai',
      allergens: ['milk'],
      dietTags: ['vegetarian'],
      estimatedCost: { total: 40, perServing: 20, currency: 'INR' },
    });
    const { json } = await callRoute(listRecipes, { url: '/api/recipes' });
    const r = json.data.recipes[0];
    for (const key of ['ingredients', 'servings', 'category', 'allergens', 'dietTags', 'estimatedCost', 'source', 'createdAt', 'updatedAt']) {
      expect(r, key).toHaveProperty(key);
    }
    expect(r.source).toBe('ai');
  });

  it('filters by category and diet type and searches title/description', async () => {
    const { user } = await createTestUser();
    await seedRecipe(user._id, { title: 'Green Smoothie', category: 'Beverage', dietType: 'Vegan', description: 'Spinach and banana' });
    await seedRecipe(user._id, { title: 'Steak', category: 'Dinner', dietType: 'Keto', description: 'Ribeye' });

    const byCategory = await callRoute(listRecipes, { url: '/api/recipes?category=Dinner' });
    expect(byCategory.json.data.recipes.map((r: { title: string }) => r.title)).toEqual(['Steak']);

    const byDiet = await callRoute(listRecipes, { url: '/api/recipes?dietType=Vegan' });
    expect(byDiet.json.data.recipes.map((r: { title: string }) => r.title)).toEqual(['Green Smoothie']);

    const bySearch = await callRoute(listRecipes, { url: '/api/recipes?search=spinach' });
    expect(bySearch.json.data.recipes).toHaveLength(1);
  });

  it('treats the search term as a literal, not a regex', async () => {
    const { user } = await createTestUser();
    await seedRecipe(user._id, { title: 'Plain Rice' });
    const res = await callRoute(listRecipes, { url: `/api/recipes?search=${encodeURIComponent('.*')}` });
    expect(res.status).toBe(200);
    expect(res.json.data.recipes).toHaveLength(0);
  });

  it('filters by ids (used by Favorites)', async () => {
    const { user } = await createTestUser();
    const a = await seedRecipe(user._id, { title: 'A' });
    await seedRecipe(user._id, { title: 'B' });
    const c = await seedRecipe(user._id, { title: 'C' });
    const res = await callRoute(listRecipes, { url: `/api/recipes?ids=${a._id},${c._id}` });
    expect(res.json.data.recipes.map((r: { title: string }) => r.title).sort()).toEqual(['A', 'C']);
  });

  it('validates query params', async () => {
    const bad = await callRoute(listRecipes, { url: '/api/recipes?category=Nope' });
    expect(bad.status).toBe(400);
    expect(bad.json.errors.category).toBeTruthy();
    expect((await callRoute(listRecipes, { url: '/api/recipes?ids=zzz' })).status).toBe(400);
    expect((await callRoute(listRecipes, { url: '/api/recipes?limit=100000' })).status).toBe(400);
  });
});

describe('GET /api/recipes/:id', () => {
  it('returns the recipe with author and comment users populated', async () => {
    const { user } = await createTestUser({ name: 'Chef Anna' });
    const recipe = await seedRecipe(user._id, { comments: [{ user: user._id, text: 'Yum' }] });
    const res = await callRoute(getRecipe, { url: `/api/recipes/${recipe._id}`, params: { id: String(recipe._id) } });
    expect(res.status).toBe(200);
    expect(res.json.data.recipe.title).toBe('Sample Pancakes');
    expect(res.json.data.recipe.author.name).toBe('Chef Anna');
    expect(res.json.data.recipe.comments[0].user.name).toBe('Chef Anna');
    expect(res.json.data.recipe.totalTime).toBe(0);
  });

  it('404s for an unknown id and 400s for a malformed id', async () => {
    const missing = String(new Types.ObjectId());
    expect((await callRoute(getRecipe, { params: { id: missing } })).status).toBe(404);
    const bad = await callRoute(getRecipe, { params: { id: 'not-an-id' } });
    expect(bad.status).toBe(400);
    expect(bad.json.message).toBe('Invalid recipe ID format');
  });
});

describe('POST /api/recipes', () => {
  it('requires authentication', async () => {
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', formData: makeRecipeForm() });
    expect(res.status).toBe(401);
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('rejects a missing image', async () => {
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, {
      method: 'POST',
      url: '/api/recipes',
      cookie,
      formData: makeRecipeForm({ image: null }),
    });
    expect(res.status).toBe(400);
    expect(res.json.message).toBe('Please upload a recipe image');
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it.each([
    ['missing title', { title: null }, 'title'],
    ['ingredients that are not JSON', { ingredients: 'oops' }, 'ingredients'],
    ['an empty ingredient list', { ingredients: '[]' }, 'ingredients'],
    ['a step without instruction', { steps: JSON.stringify([{ stepNumber: 1, instruction: '' }]) }, 'steps.0.instruction'],
    ['an invalid category', { category: 'Brunch' }, 'category'],
    ['a negative prep time', { prepTime: '-5' }, 'prepTime'],
    ['a title over 100 characters', { title: 'x'.repeat(101) }, 'title'],
  ])('rejects %s without uploading anything', async (_label, override, field) => {
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, {
      method: 'POST',
      url: '/api/recipes',
      cookie,
      formData: makeRecipeForm(override as Record<string, string | null>),
    });
    expect(res.status).toBe(400);
    expect(res.json.success).toBe(false);
    expect(res.json.errors[field]).toBeTruthy();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(await Recipe.countDocuments()).toBe(0);
  });

  it('creates a recipe: uploads the image, enriches it and stores it as a user recipe', async () => {
    const { user, cookie } = await createTestUser({ name: 'Chef Anna' });
    const res = await callRoute(createRecipe, {
      method: 'POST',
      url: '/api/recipes',
      cookie,
      formData: makeRecipeForm({ cuisine: 'Indian', tags: 'dal, comfort' }),
    });

    expect(res.status).toBe(201);
    const recipe = res.json.data.recipe;
    expect(recipe).toMatchObject({
      title: 'Test Dal',
      category: 'Dinner',
      difficulty: 'Easy',
      servings: 2,
      source: 'user',
      cuisine: 'Indian',
      tags: ['dal', 'comfort'],
      allergens: ['milk'],
      dietTags: ['vegetarian'],
      image: { url: 'https://res.cloudinary.com/demo/image/upload/savora/test-dal.png', publicId: 'savora/test-dal' },
    });
    expect(recipe.author).toMatchObject({ _id: String(user._id), name: 'Chef Anna' });
    expect(recipe.steps.map((s: { stepNumber: number }) => s.stepNumber)).toEqual([1, 2]);
    expect(recipe.ingredients[0]).toMatchObject({ name: 'Toor dal', quantity: '1 cup', foodId: 'test-food' });
    expect(recipe.nutrition.perServing.calories).toBe(250);
    expect(recipe.estimatedCost).toMatchObject({ total: 40, currency: 'INR' });

    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(enrichRecipe).toHaveBeenCalledWith({
      ingredients: [
        { name: 'Toor dal', quantity: '1 cup' },
        { name: 'Turmeric', quantity: '1 tsp' },
      ],
      servings: 2,
    });
    expect(await Recipe.countDocuments({ source: 'user' })).toBe(1);
  });

  it('still creates the recipe when enrichment throws', async () => {
    vi.mocked(enrichRecipe).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm() });
    errSpy.mockRestore();
    expect(res.status).toBe(201);
    expect(res.json.data.recipe.nutrition).toBeUndefined();
  });

  it('deletes the uploaded image again if saving the recipe fails', async () => {
    const { cookie } = await createTestUser();
    const spy = vi.spyOn(Recipe, 'create').mockRejectedValueOnce(new Error('db down') as never);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm() });
    spy.mockRestore();
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.json.message).toBe('Internal server error'); // no internals leaked
    expect(deleteImage).toHaveBeenCalledWith('savora/test-dal');
  });

  it('ignores an image field that is not a file', async () => {
    const { cookie } = await createTestUser();
    const form = makeRecipeForm({ image: null });
    form.append('image', 'just-text');
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: form });
    expect(res.status).toBe(400);
  });

  it('accepts an image File built by the helper', () => {
    expect(makeImageFile().type).toBe('image/png');
  });
});

/**
 * Stored XSS through multipart: the body WAF (shieldGuard) inspects JSON and urlencoded bodies only, so these fields are
 * validated by `@/lib/security/markup` inside the route. Nothing may reach Cloudinary or the database.
 */
describe('POST /api/recipes: markup is rejected (stored XSS through multipart)', () => {
  const ARRAY_STEP = (instruction: string) => JSON.stringify([{ stepNumber: 1, instruction }]);
  const ARRAY_ING = (name: string, quantity = '1 cup') => JSON.stringify([{ name, quantity }]);

  it.each([
    ['title: <img onerror>', { title: '<img src=x onerror=alert(1)>' }, 'title'],
    ['title: uppercase tag', { title: '<SCRIPT SRC=//evil.example/x.js></SCRIPT>' }, 'title'],
    ['title: entity-encoded script', { title: '&lt;script&gt;alert(1)&lt;/script&gt;' }, 'title'],
    ['title: plain bold tag', { title: '<b>Best</b> dal' }, 'title'],
    ['description: script tag', { description: "<script>alert('XSS')</script>" }, 'description'],
    ['description: javascript: link', { description: '<a href="javascript:alert(1)">tasty</a>' }, 'description'],
    ['ingredient name: svg onload', { ingredients: ARRAY_ING('<svg/onload=alert(1)>') }, 'ingredients.0.name'],
    ['ingredient quantity: tag', { ingredients: ARRAY_ING('Rice', '<b>1</b> cup') }, 'ingredients.0.quantity'],
    ['step: img onerror', { steps: ARRAY_STEP('Stir <img src=x onerror=alert(1)> well') }, 'steps.0.instruction'],
    ['tag: img onerror', { tags: 'comfort, <img src=x onerror=alert(1)>' }, 'tags.1'],
    ['tags: JSON array with markup', { tags: JSON.stringify(['ok', '<script>1</script>']) }, 'tags.1'],
    ['cuisine: tag', { cuisine: '<b>Indian</b>' }, 'cuisine'],
  ])('rejects %s with 400, stores nothing and never uploads', async (_label, override, field) => {
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm(override as Record<string, string | null>) });
    expect(res.status).toBe(400);
    expect(res.json.success).toBe(false);
    expect(res.json.errors[field]).toContain('HTML or script content is not allowed here');
    expect(uploadImage).not.toHaveBeenCalled();
    expect(deleteImage).not.toHaveBeenCalled();
    expect(await Recipe.countDocuments()).toBe(0);
  });

  it('validates the text before it looks at the image (no image needed to be told the title is unsafe)', async () => {
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, {
      method: 'POST',
      url: '/api/recipes',
      cookie,
      formData: makeRecipeForm({ title: '<img src=x onerror=alert(1)>', image: null }),
    });
    expect(res.status).toBe(400);
    expect(res.json.errors.title).toContain('HTML or script content is not allowed here');
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('keeps the original messages for missing fields', async () => {
    const { cookie } = await createTestUser();
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm({ title: null }) });
    expect(res.status).toBe(400);
    expect(res.json.errors.title).toEqual(['Recipe title is required']);
  });

  it('records the attempt as an xss security event for the Security Center', async () => {
    const { user, cookie } = await createTestUser();
    const payload = '<img src=x onerror=alert(1)>';
    const res = await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm({ title: payload }) });
    expect(res.status).toBe(400);
    const events = await SecurityEvent.find({ type: 'xss' }).lean();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ blocked: true, severity: 'high', owasp: 'A03', path: '/api/recipes', method: 'POST', userId: String(user._id), payload });
    expect(events[0].details).toMatchObject({ layer: 'validation', fields: ['title'] });
  });

  it('does not log an xss event for an ordinary validation error', async () => {
    const { cookie } = await createTestUser();
    await callRoute(createRecipe, { method: 'POST', url: '/api/recipes', cookie, formData: makeRecipeForm({ category: 'Brunch' }) });
    expect(await SecurityEvent.countDocuments({ type: 'xss' })).toBe(0);
  });

  it('still creates ordinary recipes whose text contains quotes, ampersands and comparison signs, stored exactly as typed', async () => {
    const { cookie } = await createTestUser();
    const title = `Tom & Jerry's "best" dal 5% off`;
    const description = 'Bake at < 180C & serve > hot. Cook for < half an hour, then rest 10 min.';
    const res = await callRoute(createRecipe, {
      method: 'POST',
      url: '/api/recipes',
      cookie,
      formData: makeRecipeForm({
        title,
        description,
        cuisine: '',
        tags: 'comfort, one-pot',
        steps: ARRAY_STEP('Fold in a bold expression (of spice) at 180C > 5 min & stir.'),
        ingredients: ARRAY_ING("Mac & Cheese", '1/2 cup (about 5% less)'),
      }),
    });
    expect(res.status).toBe(201);
    expect(res.json.data.recipe).toMatchObject({ title, description, tags: ['comfort', 'one-pot'] });
    expect(res.json.data.recipe.steps[0].instruction).toBe('Fold in a bold expression (of spice) at 180C > 5 min & stir.');
    expect(await Recipe.countDocuments()).toBe(1);
  });
});

describe('POST /api/recipes/:id/like', () => {
  it('toggles the like for the current user', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await seedRecipe(user._id);
    const params = { id: String(recipe._id) };

    const first = await callRoute(likeRecipe, { method: 'POST', cookie, params });
    expect(first.status).toBe(200);
    expect(first.json.data).toEqual({ likeCount: 1, isLiked: true });

    const second = await callRoute(likeRecipe, { method: 'POST', cookie, params });
    expect(second.json.data).toEqual({ likeCount: 0, isLiked: false });
  });

  it('requires auth and a valid recipe', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await seedRecipe(user._id);
    expect((await callRoute(likeRecipe, { method: 'POST', params: { id: String(recipe._id) } })).status).toBe(401);
    expect((await callRoute(likeRecipe, { method: 'POST', cookie, params: { id: String(new Types.ObjectId()) } })).status).toBe(404);
    expect((await callRoute(likeRecipe, { method: 'POST', cookie, params: { id: 'bad' } })).status).toBe(400);
  });
});

describe('POST /api/recipes/:id/comment', () => {
  it('adds a comment and returns the populated list', async () => {
    const { user, cookie } = await createTestUser({ name: 'Chef Anna' });
    const recipe = await seedRecipe(user._id);
    const res = await callRoute(commentRecipe, {
      method: 'POST',
      cookie,
      params: { id: String(recipe._id) },
      body: { text: '  Lovely!  ' },
    });
    expect(res.status).toBe(201);
    expect(res.json.data.comments).toHaveLength(1);
    expect(res.json.data.comments[0]).toMatchObject({ text: 'Lovely!', user: { name: 'Chef Anna' } });
  });

  it('validates the text', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await seedRecipe(user._id);
    const params = { id: String(recipe._id) };
    expect((await callRoute(commentRecipe, { method: 'POST', cookie, params, body: { text: '   ' } })).status).toBe(400);
    expect((await callRoute(commentRecipe, { method: 'POST', cookie, params, body: { text: 'x'.repeat(501) } })).status).toBe(400);
    expect((await callRoute(commentRecipe, { method: 'POST', cookie, params, body: {} })).status).toBe(400);
    expect((await callRoute(commentRecipe, { method: 'POST', params, body: { text: 'hi' } })).status).toBe(401);
  });
});

describe('DELETE /api/recipes/:id', () => {
  it('lets the author delete (and removes an uploaded image)', async () => {
    const { user, cookie } = await createTestUser();
    const recipe = await seedRecipe(user._id, { source: 'user', image: { url: 'https://res.cloudinary.com/x/y.png', publicId: 'savora/y' } });
    const res = await callRoute(deleteRecipe, { method: 'DELETE', cookie, params: { id: String(recipe._id) } });
    expect(res.status).toBe(200);
    expect(await Recipe.findById(recipe._id)).toBeNull();
    expect(deleteImage).toHaveBeenCalledWith('savora/y');
  });

  it('does not try to delete external images of seeded recipes', async () => {
    const { user, cookie } = await createTestUser({ role: 'admin' });
    const recipe = await seedRecipe(user._id, { source: 'seed' });
    await callRoute(deleteRecipe, { method: 'DELETE', cookie, params: { id: String(recipe._id) } });
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it('forbids other users but allows admins', async () => {
    const author = await createTestUser();
    const other = await createTestUser();
    const admin = await createTestUser({ role: 'admin' });
    const recipe = await seedRecipe(author.user._id);
    const params = { id: String(recipe._id) };

    expect((await callRoute(deleteRecipe, { method: 'DELETE', params })).status).toBe(401);
    expect((await callRoute(deleteRecipe, { method: 'DELETE', cookie: other.cookie, params })).status).toBe(403);
    expect(await Recipe.countDocuments()).toBe(1);
    expect((await callRoute(deleteRecipe, { method: 'DELETE', cookie: admin.cookie, params })).status).toBe(200);
    expect(await Recipe.countDocuments()).toBe(0);
  });
});
