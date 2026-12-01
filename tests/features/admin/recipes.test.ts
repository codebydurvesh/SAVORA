import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Never touch Cloudinary or the (separately owned) food knowledge base; every upload gets a distinct readable id.
const uploads = vi.hoisted(() => ({ n: 0 }));
vi.mock('@/lib/cloudinary', () => ({
  uploadImage: vi.fn(async (_file: File, opts: { folder?: string; publicIdHint?: string } = {}) => {
    uploads.n += 1;
    const slug = (opts.publicIdHint ?? 'upload').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return {
      url: `https://res.cloudinary.com/demo/image/upload/${opts.folder}/${slug}-${uploads.n}.png`,
      publicId: `${opts.folder}/${slug}-${uploads.n}`,
    };
  }),
  deleteImage: vi.fn(async () => undefined),
}));

vi.mock('@/lib/food', () => {
  const zero = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
  return {
    enrichRecipe: vi.fn((r: { ingredients: { name: string; quantity: string }[]; servings: number }) => ({
      ingredients: r.ingredients.map((i) => ({ ...i, amount: 1, unit: 'cup', grams: 100, foodId: 'test-food' })),
      nutrition: {
        perServing: { ...zero, calories: 1000 / r.servings },
        total: { ...zero, calories: 1000 },
        coverage: 1,
        computedAt: new Date(),
      },
      allergens: r.ingredients.some((i) => /milk/i.test(i.name)) ? ['milk'] : [],
      dietTags: ['vegetarian'],
      estimatedCost: { total: 40, perServing: 40 / r.servings, currency: 'INR' },
    })),
  };
});

import { GET as listRecipes, POST as createRecipe } from '@/app/api/admin/recipes/route';
import { DELETE as deleteRecipe, GET as getRecipe, PUT as updateRecipe } from '@/app/api/admin/recipes/[id]/route';
import { deleteImage, uploadImage } from '@/lib/cloudinary';
import { enrichRecipe } from '@/lib/food';
import { IMG_HOSTS } from '@/lib/security/headers';
import { Recipe } from '@/models/Recipe';
import { SecurityEvent } from '@/models/SecurityEvent';
import { User } from '@/models/User';
import { callRoute, createTestUser, makeImageFile, makeRecipeForm, setupTestDB } from '../../helpers';

setupTestDB();

beforeEach(() => {
  vi.mocked(uploadImage).mockClear();
  vi.mocked(deleteImage).mockClear();
  vi.mocked(enrichRecipe).mockClear();
});

const CDN = 'https://res.cloudinary.com/demo/image/upload/v1/dish.png';

const create = (cookie: string | undefined, formData: FormData) =>
  callRoute(createRecipe, { method: 'POST', url: '/api/admin/recipes', cookie, formData });
const update = (id: string, cookie: string | undefined, fields: Record<string, string | File>) => {
  const formData = new FormData();
  for (const [k, v] of Object.entries(fields)) formData.append(k, v);
  return callRoute(updateRecipe, { method: 'PUT', url: `/api/admin/recipes/${id}`, cookie, params: { id }, formData });
};
const remove = (id: string, cookie?: string) =>
  callRoute(deleteRecipe, { method: 'DELETE', url: `/api/admin/recipes/${id}`, cookie, params: { id } });
const detail = (id: string, cookie?: string) => callRoute(getRecipe, { url: `/api/admin/recipes/${id}`, cookie, params: { id } });

/** the admin form: `imageUrl` instead of a file unless overridden */
const urlForm = (overrides: Record<string, string | File | null> = {}) => makeRecipeForm({ image: null, imageUrl: CDN, ...overrides });

async function seedRecipe(author: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return Recipe.create({
    title: 'Sample Pancakes',
    description: 'Fluffy pancakes',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
    ingredients: [{ name: 'Flour', quantity: '2 cups' }],
    steps: [{ stepNumber: 1, instruction: 'Mix.' }],
    category: 'Breakfast',
    dietType: 'Balanced',
    servings: 2,
    author,
    ...overrides,
  });
}

const ROW_KEYS = [
  'authorId',
  'authorName',
  'category',
  'commentCount',
  'createdAt',
  'cuisine',
  'description',
  'dietType',
  'difficulty',
  'id',
  'imageUrl',
  'likeCount',
  'source',
  'title',
];

describe('admin gate on every recipe route', () => {
  const id = String(new Types.ObjectId());
  const cases = [
    ['GET /api/admin/recipes', (cookie?: string) => callRoute(listRecipes, { url: '/api/admin/recipes', cookie })],
    ['POST /api/admin/recipes', (cookie?: string) => create(cookie, urlForm())],
    ['GET /api/admin/recipes/:id', (cookie?: string) => detail(id, cookie)],
    ['PUT /api/admin/recipes/:id', (cookie?: string) => update(id, cookie, { title: 'x' })],
    ['DELETE /api/admin/recipes/:id', (cookie?: string) => remove(id, cookie)],
  ] as const;

  it.each(cases)('%s: 401 without a session', async (_name, call) => {
    expect((await call()).status).toBe(401);
  });

  it.each(cases)('%s: 403 for a signed-in non-admin', async (_name, call) => {
    const { cookie } = await createTestUser();
    expect((await call(cookie)).status).toBe(403);
  });

  it('a non-admin changes nothing', async () => {
    const { cookie } = await createTestUser();
    const { user } = await createTestUser();
    const recipe = await seedRecipe(user._id);
    await create(cookie, urlForm());
    await update(String(recipe._id), cookie, { title: 'Hacked' });
    await remove(String(recipe._id), cookie);
    expect(await Recipe.countDocuments()).toBe(1);
    expect((await Recipe.findById(recipe._id).lean())?.title).toBe('Sample Pancakes');
    expect(uploadImage).not.toHaveBeenCalled();
  });
});

describe('GET /api/admin/recipes', () => {
  it('lists newest first with the contract shape, author names, counts and pagination', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user: chef } = await createTestUser({ name: 'Chef Anna' });
    const { user: fan } = await createTestUser();
    for (let i = 1; i <= 4; i++) {
      await seedRecipe(chef._id, {
        title: `Recipe ${i}`,
        cuisine: i === 4 ? 'Indian' : undefined,
        likes: i === 4 ? [chef._id, fan._id] : [],
        comments: i === 4 ? [{ user: fan._id, text: 'Yum' }, { user: chef._id, text: 'Thanks' }, { user: fan._id, text: 'More' }] : [],
      });
    }

    const res = await callRoute(listRecipes, { url: '/api/admin/recipes?limit=3', cookie });
    expect(res.status).toBe(200);
    const { items, pagination } = res.json.data;
    expect(pagination).toEqual({ page: 1, limit: 3, total: 4, pages: 2 });
    expect(items.map((r: { title: string }) => r.title)).toEqual(['Recipe 4', 'Recipe 3', 'Recipe 2']);
    expect(Object.keys(items[0]).sort()).toEqual(ROW_KEYS);
    expect(items[0]).toMatchObject({
      authorName: 'Chef Anna',
      authorId: String(chef._id),
      imageUrl: 'https://images.pexels.com/photos/1/x.jpeg',
      cuisine: 'Indian',
      likeCount: 2,
      commentCount: 3,
      source: 'user',
      category: 'Breakfast',
    });
    expect(items[1].cuisine).toBeNull();
    expect(typeof items[0].imageUrl).toBe('string'); // flat string, not { url }
    // the list never ships comment texts, ingredients or nutrition
    expect(res.text).not.toMatch(/Yum|ingredients|nutrition|steps/);

    const page2 = await callRoute(listRecipes, { url: '/api/admin/recipes?limit=3&page=2', cookie });
    expect(page2.json.data.items.map((r: { title: string }) => r.title)).toEqual(['Recipe 1']);
  });

  it('searches title + description, filters by category, and treats the search as a literal', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser();
    await seedRecipe(user._id, { title: 'Green Smoothie', category: 'Beverage', description: 'Spinach and banana' });
    await seedRecipe(user._id, { title: 'Steak', category: 'Dinner', description: 'Ribeye' });
    await seedRecipe(user._id, { title: 'Dinner Rolls', category: 'Snack', description: 'Soft bread' });

    const titles = async (qs: string) =>
      (await callRoute(listRecipes, { url: `/api/admin/recipes?${qs}`, cookie })).json.data.items.map((r: { title: string }) => r.title).sort();
    expect(await titles('search=spinach')).toEqual(['Green Smoothie']);
    expect(await titles('search=STEAK')).toEqual(['Steak']);
    expect(await titles('category=Dinner')).toEqual(['Steak']);
    expect(await titles('search=dinner')).toEqual(['Dinner Rolls']);
    expect(await titles('search=dinner&category=Snack')).toEqual(['Dinner Rolls']);
    expect(await titles(`search=${encodeURIComponent('.*')}`)).toEqual([]);
  });

  it('validates the query (category enum, limit max 50)', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    expect((await callRoute(listRecipes, { url: '/api/admin/recipes?category=Brunch', cookie })).status).toBe(400);
    expect((await callRoute(listRecipes, { url: '/api/admin/recipes?limit=51', cookie })).status).toBe(400);
    expect((await callRoute(listRecipes, { url: '/api/admin/recipes?limit=50', cookie })).status).toBe(200);
    const def = await callRoute(listRecipes, { url: '/api/admin/recipes', cookie });
    expect(def.json.data.pagination).toMatchObject({ page: 1, limit: 10, total: 0, pages: 0 });
  });
});

describe('GET /api/admin/recipes/:id', () => {
  it('returns the full detail', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser({ name: 'Chef Anna' });
    const recipe = await seedRecipe(user._id, {
      title: 'Detail Dal',
      tags: ['dal', 'comfort'],
      prepTime: 5,
      cookTime: 25,
      servings: 4,
      steps: [{ stepNumber: 1, instruction: 'Boil.' }, { stepNumber: 2, instruction: 'Temper.' }],
      ingredients: [{ name: 'Toor dal', quantity: '1 cup', grams: 200, foodId: 'toor' }],
      comments: [{ user: user._id, text: 'secret comment text' }],
    });
    const res = await detail(String(recipe._id), cookie);
    expect(res.status).toBe(200);
    const r = res.json.data.recipe;
    expect(Object.keys(r).sort()).toEqual([...ROW_KEYS, 'cookTime', 'ingredients', 'prepTime', 'servings', 'steps', 'tags'].sort());
    expect(r).toMatchObject({
      id: String(recipe._id),
      title: 'Detail Dal',
      authorName: 'Chef Anna',
      tags: ['dal', 'comfort'],
      prepTime: 5,
      cookTime: 25,
      servings: 4,
      commentCount: 1,
      ingredients: [{ name: 'Toor dal', quantity: '1 cup' }],
      steps: [{ stepNumber: 1, instruction: 'Boil.' }, { stepNumber: 2, instruction: 'Temper.' }],
    });
    expect(res.text).not.toMatch(/secret comment text|foodId|grams/);
  });

  it('400 for a malformed id, 404 for an unknown one', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    expect((await detail('nope', cookie)).status).toBe(400);
    expect((await detail(String(new Types.ObjectId()), cookie)).status).toBe(404);
  });
});

describe('POST /api/admin/recipes', () => {
  it('creates a recipe from an uploaded file (readable public id, enriched, authored by the admin)', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin', name: 'Root Admin' });
    const res = await create(cookie, makeRecipeForm({ title: 'Butter Chicken', cuisine: 'Indian', tags: 'curry, creamy', ingredients: JSON.stringify([{ name: 'Milk', quantity: '1 cup' }]) }));

    expect(res.status).toBe(201);
    const r = res.json.data.recipe;
    expect(Object.keys(r).sort()).toEqual(ROW_KEYS);
    expect(r).toMatchObject({
      title: 'Butter Chicken',
      source: 'user',
      authorId: String(admin._id),
      authorName: 'Root Admin',
      category: 'Dinner',
      cuisine: 'Indian',
      likeCount: 0,
      commentCount: 0,
    });
    expect(r.imageUrl).toBe('https://res.cloudinary.com/demo/image/upload/savora/recipes/butter-chicken-1.png');

    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(uploadImage).mock.calls[0][1]).toEqual({ folder: 'savora/recipes', publicIdHint: 'Butter Chicken' });

    const stored = (await Recipe.findById(r.id).lean())!;
    expect(stored.image).toEqual({ url: r.imageUrl, publicId: 'savora/recipes/butter-chicken-1' });
    expect(stored.source).toBe('user');
    expect(stored.tags).toEqual(['curry', 'creamy']);
    expect(stored.allergens).toEqual(['milk']);
    expect(stored.nutrition?.perServing.calories).toBe(500);
    expect(stored.estimatedCost?.total).toBe(40);
    expect(stored.steps.map((s) => s.stepNumber)).toEqual([1, 2]);
    expect(enrichRecipe).toHaveBeenCalledWith({ ingredients: [{ name: 'Milk', quantity: '1 cup' }], servings: 2 });
  });

  it('creates a recipe from an imageUrl on an allowed host without uploading anything', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await create(cookie, urlForm({ title: 'Url Dal' }));
    expect(res.status).toBe(201);
    expect(res.json.data.recipe.imageUrl).toBe(CDN);
    expect(uploadImage).not.toHaveBeenCalled();
    const stored = (await Recipe.findById(res.json.data.recipe.id).lean())!;
    expect(stored.image.url).toBe(CDN);
    expect(stored.image.publicId).toBeUndefined();
  });

  it('prefers the file when both a file and an imageUrl are sent', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await create(cookie, makeRecipeForm({ imageUrl: CDN }));
    expect(res.status).toBe(201);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(res.json.data.recipe.imageUrl).not.toBe(CDN);
  });

  it('requires an image file or an imageUrl', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await create(cookie, makeRecipeForm({ image: null }));
    expect(res.status).toBe(400);
    expect(res.json.message).toBe('Please provide an image or an imageUrl');
    expect(await Recipe.countDocuments()).toBe(0);
  });

  describe('imageUrl allowlist', () => {
    it.each(IMG_HOSTS.map((h) => `${h}/x/photo.jpg`))('accepts %s', async (url) => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(cookie, urlForm({ imageUrl: url }));
      expect(res.status).toBe(201);
      expect(res.json.data.recipe.imageUrl).toBe(url);
    });

    it.each([
      ['plain http', 'http://res.cloudinary.com/x.png'],
      ['a foreign host', 'https://evil.example/x.png'],
      ['a look-alike sub-domain', 'https://res.cloudinary.com.evil.example/x.png'],
      ['credentials before the host', 'https://res.cloudinary.com@evil.example/x.png'],
      ['another port', 'https://res.cloudinary.com:8443/x.png'],
      ['a javascript: URL', 'javascript:alert(1)'],
      ['a data: URL', 'data:image/png;base64,AAAA'],
      ['not a URL', 'just some text'],
    ])('rejects %s', async (_label, url) => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(cookie, urlForm({ imageUrl: url }));
      expect(res.status).toBe(400);
      expect(res.json.errors.imageUrl).toBeTruthy();
      expect(await Recipe.countDocuments()).toBe(0);
      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('names the allowed hosts in the message', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(cookie, urlForm({ imageUrl: 'https://evil.example/x.png' }));
      for (const host of ['res.cloudinary.com', 'images.pexels.com', 'media.istockphoto.com', 'images.unsplash.com']) {
        expect(res.json.message).toContain(host);
      }
    });

    it('still validates imageUrl when a file is uploaded too (nothing is uploaded)', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(cookie, makeRecipeForm({ imageUrl: 'https://evil.example/x.png' }));
      expect(res.status).toBe(400);
      expect(uploadImage).not.toHaveBeenCalled();
    });
  });

  describe('markup is rejected (multipart bypasses the body WAF, so this is the gate)', () => {
    const PAYLOADS = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>'];
    const FIELDS: Array<[string, (p: string) => Record<string, string>, string]> = [
      ['title', (p) => ({ title: `Dal ${p}` }), 'title'],
      ['description', (p) => ({ description: p }), 'description'],
      ['cuisine', (p) => ({ cuisine: p }), 'cuisine'],
      ['a tag', (p) => ({ tags: JSON.stringify(['fine', p]) }), 'tags.1'],
      ['an ingredient name', (p) => ({ ingredients: JSON.stringify([{ name: p, quantity: '1 cup' }]) }), 'ingredients.0.name'],
      ['an ingredient quantity', (p) => ({ ingredients: JSON.stringify([{ name: 'Rice', quantity: p }]) }), 'ingredients.0.quantity'],
      ['a step', (p) => ({ steps: JSON.stringify([{ instruction: 'Fine' }, { instruction: p }]) }), 'steps.1.instruction'],
    ];
    const cases = FIELDS.flatMap(([label, build, errorKey]) => PAYLOADS.map((p) => [label, p, build(p), errorKey] as const));

    it.each(cases)('POST: %s containing %s -> 400, nothing stored or uploaded', async (_label, _payload, override, errorKey) => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(cookie, makeRecipeForm(override));
      expect(res.status).toBe(400);
      expect(res.json.errors[errorKey]).toEqual(['HTML or script content is not allowed here']);
      expect(await Recipe.countDocuments()).toBe(0);
      expect(uploadImage).not.toHaveBeenCalled();
    });

    it.each(cases)('PUT: %s containing %s -> 400 and the recipe is unchanged', async (_label, _payload, override, errorKey) => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const { user } = await createTestUser();
      const recipe = await seedRecipe(user._id);
      const before = JSON.stringify(await Recipe.findById(recipe._id).lean());
      const res = await update(String(recipe._id), cookie, override);
      expect(res.status).toBe(400);
      expect(res.json.errors[errorKey]).toBeTruthy();
      expect(JSON.stringify(await Recipe.findById(recipe._id).lean())).toBe(before);
      expect(uploadImage).not.toHaveBeenCalled();
    });

    it('lets harmless punctuation through', async () => {
      const { cookie } = await createTestUser({ role: 'admin' });
      const res = await create(
        cookie,
        makeRecipeForm({ title: "Chef's Salt & Pepper Chicken", description: 'Bake until < 20 min remain, then 5 > 3 is true.' })
      );
      expect(res.status).toBe(201);
      expect(res.json.data.recipe.title).toBe("Chef's Salt & Pepper Chicken");
    });
  });

  it('validates the other fields like the public route (and uploads nothing)', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const bad: Array<[Record<string, string | null>, string]> = [
      [{ title: null }, 'title'],
      [{ ingredients: '[]' }, 'ingredients'],
      [{ ingredients: 'oops' }, 'ingredients'],
      [{ steps: JSON.stringify([{ instruction: '' }]) }, 'steps.0.instruction'],
      [{ category: 'Brunch' }, 'category'],
      [{ prepTime: '-5' }, 'prepTime'],
      [{ servings: '0' }, 'servings'],
      [{ title: 'x'.repeat(101) }, 'title'],
    ];
    for (const [override, field] of bad) {
      const res = await create(cookie, makeRecipeForm(override));
      expect(res.status, JSON.stringify(override)).toBe(400);
      expect(res.json.errors[field], field).toBeTruthy();
    }
    expect(uploadImage).not.toHaveBeenCalled();
    expect(await Recipe.countDocuments()).toBe(0);
  });

  it('rejects an image with embedded code before uploading', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const evil = makeImageFile({ bytes: Uint8Array.from([...png, ...Buffer.from('<script>alert(1)</script>')]) });
    const res = await create(cookie, makeRecipeForm({ image: evil }));
    expect(res.status).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
    expect(await SecurityEvent.countDocuments({ type: 'upload_rejected' })).toBe(1);
  });

  it('ignores fields it does not own (source, author, likes)', async () => {
    const { user: admin, cookie } = await createTestUser({ role: 'admin' });
    const { user: other } = await createTestUser();
    const res = await create(cookie, urlForm({ source: 'seed', author: String(other._id), likes: String(other._id) }));
    expect(res.status).toBe(201);
    const stored = (await Recipe.findById(res.json.data.recipe.id).lean())!;
    expect(stored.source).toBe('user');
    expect(String(stored.author)).toBe(String(admin._id));
    expect(stored.likes).toHaveLength(0);
  });

  it('still creates the recipe when enrichment throws, and removes the upload when saving fails', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(enrichRecipe).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const ok = await create(cookie, makeRecipeForm());
    expect(ok.status).toBe(201);
    expect((await Recipe.findById(ok.json.data.recipe.id).lean())?.nutrition).toBeUndefined();

    vi.mocked(deleteImage).mockClear();
    const spy = vi.spyOn(Recipe, 'create').mockRejectedValueOnce(new Error('db down') as never);
    const failed = await create(cookie, makeRecipeForm({ title: 'Will Fail' }));
    spy.mockRestore();
    errSpy.mockRestore();
    expect(failed.status).toBe(500);
    expect(failed.json.message).toBe('Internal server error');
    expect(deleteImage).toHaveBeenCalledWith(expect.stringMatching(/^savora\/recipes\/will-fail-/));
  });
});

describe('PUT /api/admin/recipes/:id', () => {
  async function setup(overrides: Record<string, unknown> = {}) {
    const admin = await createTestUser({ role: 'admin' });
    const { user: author } = await createTestUser({ name: 'Chef Anna' });
    const recipe = await seedRecipe(author._id, {
      title: 'Old Title',
      cuisine: 'Thai',
      tags: ['one', 'two'],
      source: 'user',
      image: { url: 'https://res.cloudinary.com/demo/old.png', publicId: 'savora/recipes/old-aaaa' },
      ...overrides,
    });
    return { ...admin, author, recipe, id: String(recipe._id) };
  }

  it('updates the fields that are sent and leaves the rest alone (author and source never change)', async () => {
    const { cookie, id, author } = await setup();
    const res = await update(id, cookie, {
      title: 'New Title',
      description: 'New description',
      category: 'Dinner',
      difficulty: 'Hard',
      dietType: 'Vegan',
      prepTime: '15',
      steps: JSON.stringify([{ instruction: 'First' }, { instruction: 'Second' }]),
      tags: 'a, b, c',
    });
    expect(res.status).toBe(200);
    expect(Object.keys(res.json.data.recipe).sort()).toEqual(ROW_KEYS); // a row, not the detail
    expect(res.json.data.recipe).toMatchObject({ id, title: 'New Title', category: 'Dinner', difficulty: 'Hard', dietType: 'Vegan', authorName: 'Chef Anna', cuisine: 'Thai' });

    const stored = (await Recipe.findById(id).lean())!;
    expect(stored).toMatchObject({ title: 'New Title', description: 'New description', prepTime: 15, cuisine: 'Thai', servings: 2 });
    expect(stored.tags).toEqual(['a', 'b', 'c']);
    expect(stored.steps.map((s) => [s.stepNumber, s.instruction])).toEqual([[1, 'First'], [2, 'Second']]);
    expect(stored.ingredients[0].name).toBe('Flour'); // untouched
    expect(String(stored.author)).toBe(String(author._id));
    expect(stored.source).toBe('user');
    expect(uploadImage).not.toHaveBeenCalled();
    expect(enrichRecipe).not.toHaveBeenCalled(); // neither ingredients nor servings changed
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it('re-enriches when ingredients or servings change', async () => {
    const { cookie, id } = await setup({ allergens: ['milk'] });
    await update(id, cookie, { ingredients: JSON.stringify([{ name: 'Rice', quantity: '2 cups' }, { name: 'Milk', quantity: '1 cup' }]) });
    expect(enrichRecipe).toHaveBeenLastCalledWith({ ingredients: [{ name: 'Rice', quantity: '2 cups' }, { name: 'Milk', quantity: '1 cup' }], servings: 2 });
    const first = (await Recipe.findById(id).lean())!;
    expect(first.ingredients.map((i) => i.name)).toEqual(['Rice', 'Milk']);
    expect(first.allergens).toEqual(['milk']);

    // only servings: re-enrich with the stored ingredients
    await update(id, cookie, { servings: '4' });
    expect(enrichRecipe).toHaveBeenLastCalledWith({ ingredients: [{ name: 'Rice', quantity: '2 cups' }, { name: 'Milk', quantity: '1 cup' }], servings: 4 });
    const second = (await Recipe.findById(id).lean())!;
    expect(second.servings).toBe(4);
    expect(second.nutrition?.perServing.calories).toBe(250);
  });

  it('drops stale nutrition / allergens when new ingredients cannot be enriched', async () => {
    const { cookie, id } = await setup({ allergens: ['milk'], estimatedCost: { total: 10, perServing: 5, currency: 'INR' } });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(enrichRecipe).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const res = await update(id, cookie, { ingredients: JSON.stringify([{ name: 'Rice', quantity: '1 cup' }]) });
    errSpy.mockRestore();
    expect(res.status).toBe(200);
    const stored = (await Recipe.findById(id).lean())!;
    expect(stored.ingredients.map((i) => i.name)).toEqual(['Rice']);
    expect(stored.allergens).toEqual([]);
    expect(stored.nutrition).toBeUndefined();
    expect(stored.estimatedCost).toBeUndefined();
  });

  it('replaces the picture with an uploaded file and deletes the old upload only after saving', async () => {
    const { cookie, id } = await setup();
    const res = await update(id, cookie, { image: makeImageFile(), title: 'Fresh Look' });
    expect(res.status).toBe(200);
    expect(vi.mocked(uploadImage).mock.calls[0][1]).toEqual({ folder: 'savora/recipes', publicIdHint: 'Fresh Look' });

    const stored = (await Recipe.findById(id).lean())!;
    expect(stored.image.publicId).toMatch(/^savora\/recipes\/fresh-look-/);
    expect(res.json.data.recipe.imageUrl).toBe(stored.image.url);
    expect(deleteImage).toHaveBeenCalledTimes(1);
    expect(deleteImage).toHaveBeenCalledWith('savora/recipes/old-aaaa');
    expect(vi.mocked(uploadImage).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deleteImage).mock.invocationCallOrder[0]);
  });

  it('replaces the picture with an imageUrl: no stale publicId stays, the old upload is deleted', async () => {
    const { cookie, id } = await setup();
    const url = 'https://images.unsplash.com/photo-123?w=800';
    const res = await update(id, cookie, { imageUrl: url });
    expect(res.status).toBe(200);
    expect(res.json.data.recipe.imageUrl).toBe(url);
    const stored = (await Recipe.findById(id).lean())!;
    expect(stored.image.url).toBe(url);
    expect(stored.image.publicId).toBeUndefined();
    expect(uploadImage).not.toHaveBeenCalled();
    expect(deleteImage).toHaveBeenCalledWith('savora/recipes/old-aaaa');
  });

  it('keeps the picture (and its Cloudinary asset) when the same imageUrl is sent again', async () => {
    const { cookie, id } = await setup();
    const res = await update(id, cookie, { imageUrl: 'https://res.cloudinary.com/demo/old.png', title: 'Renamed' });
    expect(res.status).toBe(200);
    expect(deleteImage).not.toHaveBeenCalled();
    expect((await Recipe.findById(id).lean())?.image.publicId).toBe('savora/recipes/old-aaaa');
  });

  it('never deletes a seeded recipe image from Cloudinary', async () => {
    const { cookie, id } = await setup({ source: 'seed', image: { url: 'https://images.pexels.com/photos/9/seed.jpeg', publicId: 'savora/seed/dish' } });
    const res = await update(id, cookie, { image: makeImageFile() });
    expect(res.status).toBe(200);
    expect(deleteImage).not.toHaveBeenCalled();
    expect((await Recipe.findById(id).lean())?.source).toBe('seed');
  });

  it('keeps the old picture and removes the new upload when saving fails', async () => {
    const { cookie, id } = await setup();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(Recipe.prototype, 'save').mockRejectedValueOnce(new Error('db down') as never);
    const res = await update(id, cookie, { image: makeImageFile(), title: 'Will Fail' });
    spy.mockRestore();
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(deleteImage).toHaveBeenCalledTimes(1);
    expect(deleteImage).toHaveBeenCalledWith(expect.stringMatching(/^savora\/recipes\/will-fail-/));
    expect(deleteImage).not.toHaveBeenCalledWith('savora/recipes/old-aaaa');
    expect((await Recipe.findById(id).lean())?.image.publicId).toBe('savora/recipes/old-aaaa');
  });

  it('a blank cuisine / tags field clears them; a blank required field is rejected', async () => {
    const { cookie, id } = await setup();
    const cleared = await update(id, cookie, { cuisine: '', tags: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.json.data.recipe.cuisine).toBeNull();
    const stored = (await Recipe.findById(id).lean())!;
    expect(stored.cuisine).toBeUndefined();
    expect(stored.tags).toEqual([]);

    const blankTitle = await update(id, cookie, { title: '   ' });
    expect(blankTitle.status).toBe(400);
    expect(blankTitle.json.errors.title).toBeTruthy();
    expect((await Recipe.findById(id).lean())?.title).toBe('Old Title');
  });

  it('validates the id, the fields and the imageUrl host (nothing uploaded or changed)', async () => {
    const { cookie, id } = await setup();
    expect((await update('nope', cookie, { title: 'x' })).status).toBe(400);
    expect((await update(String(new Types.ObjectId()), cookie, { title: 'x' })).status).toBe(404);
    expect((await update(id, cookie, { category: 'Brunch' })).status).toBe(400);
    expect((await update(id, cookie, { ingredients: '[]' })).status).toBe(400);
    const badHost = await update(id, cookie, { imageUrl: 'https://evil.example/x.png', image: makeImageFile() });
    expect(badHost.status).toBe(400);
    expect(uploadImage).not.toHaveBeenCalled();
    expect((await Recipe.findById(id).lean())?.title).toBe('Old Title');
  });
});

describe('DELETE /api/admin/recipes/:id', () => {
  it("deletes any user's recipe with its uploaded picture, and removes it from favorites", async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser();
    const recipe = await seedRecipe(user._id, { image: { url: 'https://res.cloudinary.com/demo/a.png', publicId: 'savora/recipes/a-1111' } });
    await User.updateOne({ _id: user._id }, { $set: { favorites: [recipe._id] } });

    const res = await remove(String(recipe._id), cookie);
    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({});
    expect(await Recipe.findById(recipe._id)).toBeNull();
    expect(deleteImage).toHaveBeenCalledWith('savora/recipes/a-1111');
    expect((await User.findById(user._id).lean())?.favorites).toHaveLength(0);
    const event = await SecurityEvent.findOne({ type: 'admin_action' }).lean();
    expect(event?.details).toMatchObject({ action: 'recipe_deleted', recipeId: String(recipe._id) });
  });

  it('never deletes the external image of a seeded recipe', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { user } = await createTestUser();
    const seed = await seedRecipe(user._id, { source: 'seed', image: { url: 'https://images.pexels.com/x.jpeg', publicId: 'savora/seed/x' } });
    expect((await remove(String(seed._id), cookie)).status).toBe(200);
    expect(await Recipe.countDocuments()).toBe(0);
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it('400 for a malformed id, 404 for an unknown one', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    expect((await remove('nope', cookie)).status).toBe(400);
    expect((await remove(String(new Types.ObjectId()), cookie)).status).toBe(404);
  });
});
