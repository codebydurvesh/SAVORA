import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/cloudinary', () => ({
  uploadImage: vi.fn(async () => ({ url: 'https://res.cloudinary.com/demo/image/upload/savora/ing.png', publicId: 'savora/ing' })),
  deleteImage: vi.fn(async () => undefined),
}));
vi.mock('@/lib/food', () => ({
  enrichRecipe: vi.fn((r: { ingredients: unknown[] }) => ({
    ingredients: r.ingredients,
    nutrition: undefined,
    allergens: [],
    dietTags: [],
    estimatedCost: undefined,
  })),
}));

import { Types } from 'mongoose';
import { GET as listIngredients, POST as createIngredient } from '@/app/api/ingredients/route';
import { GET as getIngredient } from '@/app/api/ingredients/[id]/route';
import { POST as seedIngredients } from '@/app/api/ingredients/seed/route';
import { POST as seedRecipes } from '@/app/api/recipes/seed/route';
import { POST as seedAll } from '@/app/api/seed/route';
import { uploadImage } from '@/lib/cloudinary';
import { Ingredient } from '@/models/Ingredient';
import { SecurityEvent } from '@/models/SecurityEvent';
import { callRoute, createTestUser, makeImageFile, setupTestDB } from '../helpers';

setupTestDB();

beforeEach(() => vi.mocked(uploadImage).mockClear());

async function makeIngredient(over: Record<string, unknown> = {}) {
  return Ingredient.create({
    name: 'Tomatoes',
    image: { url: 'https://images.pexels.com/photos/1/t.jpeg' },
    category: 'Vegetables',
    unit: 'kg',
    pricePerUnit: 40,
    ...over,
  });
}

function ingredientForm(fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return form;
}

describe('GET /api/ingredients', () => {
  it('lists the catalogue sorted by name with category + search filters', async () => {
    await makeIngredient({ name: 'Tomatoes' });
    await makeIngredient({ name: 'Milk', category: 'Dairy', unit: 'liter' });
    await makeIngredient({ name: 'Apples', category: 'Fruits' });

    const all = await callRoute(listIngredients, { url: '/api/ingredients' });
    expect(all.json.data.ingredients.map((i: { name: string }) => i.name)).toEqual(['Apples', 'Milk', 'Tomatoes']);

    const dairy = await callRoute(listIngredients, { url: '/api/ingredients?category=Dairy' });
    expect(dairy.json.data.ingredients).toHaveLength(1);

    const search = await callRoute(listIngredients, { url: '/api/ingredients?search=tom' });
    expect(search.json.data.ingredients.map((i: { name: string }) => i.name)).toEqual(['Tomatoes']);

    const literal = await callRoute(listIngredients, { url: `/api/ingredients?search=${encodeURIComponent('.*')}` });
    expect(literal.json.data.ingredients).toHaveLength(0);
  });

  it('rejects an unknown category', async () => {
    expect((await callRoute(listIngredients, { url: '/api/ingredients?category=Nope' })).status).toBe(400);
  });
});

describe('GET /api/ingredients/:id', () => {
  it('returns one ingredient, 404 / 400 otherwise', async () => {
    const ing = await makeIngredient();
    const ok = await callRoute(getIngredient, { params: { id: String(ing._id) } });
    expect(ok.status).toBe(200);
    expect(ok.json.data.ingredient.name).toBe('Tomatoes');
    expect((await callRoute(getIngredient, { params: { id: String(new Types.ObjectId()) } })).status).toBe(404);
    expect((await callRoute(getIngredient, { params: { id: 'x' } })).status).toBe(400);
  });
});

describe('POST /api/ingredients (admin only)', () => {
  const fields = { name: 'Basil', category: 'Vegetables', unit: 'bunch', pricePerUnit: '20', imageUrl: 'https://images.pexels.com/photos/2/basil.jpeg' };

  it('is forbidden for normal users and anonymous callers', async () => {
    const { cookie } = await createTestUser();
    expect((await callRoute(createIngredient, { method: 'POST', formData: ingredientForm(fields) })).status).toBe(401);
    expect((await callRoute(createIngredient, { method: 'POST', cookie, formData: ingredientForm(fields) })).status).toBe(403);
    expect(await Ingredient.countDocuments()).toBe(0);
  });

  it('creates from an imageUrl', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await callRoute(createIngredient, { method: 'POST', cookie, formData: ingredientForm(fields) });
    expect(res.status).toBe(201);
    expect(res.json.data.ingredient).toMatchObject({ name: 'Basil', pricePerUnit: 20, stock: 100 });
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('creates from an uploaded file', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const { imageUrl: _unused, ...rest } = fields;
    void _unused;
    const res = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ ...rest, image: makeImageFile() }),
    });
    expect(res.status).toBe(201);
    expect(res.json.data.ingredient.image).toMatchObject({ publicId: 'savora/ing' });
  });

  it('validates input, requires an image and rejects duplicates (case-insensitive)', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const noPrice = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ name: 'Basil', imageUrl: fields.imageUrl }),
    });
    expect(noPrice.status).toBe(400);
    expect(noPrice.json.errors.pricePerUnit).toBeTruthy();

    const httpUrl = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ ...fields, imageUrl: 'http://insecure.example.com/a.jpg' }),
    });
    expect(httpUrl.status).toBe(400);

    const { imageUrl: _drop, ...noImage } = fields;
    void _drop;
    expect((await callRoute(createIngredient, { method: 'POST', cookie, formData: ingredientForm(noImage) })).status).toBe(400);

    await callRoute(createIngredient, { method: 'POST', cookie, formData: ingredientForm(fields) });
    const dup = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ ...fields, name: 'basil' }),
    });
    expect(dup.status).toBe(400);
    expect(dup.json.message).toBe('Ingredient already exists');
  });
});

/** multipart bodies skip the body WAF, so the route itself must keep markup out of the catalogue (stored XSS). */
describe('POST /api/ingredients: markup is rejected (stored XSS through multipart)', () => {
  const base = { name: 'Basil', category: 'Vegetables', unit: 'bunch', pricePerUnit: '20', imageUrl: 'https://images.pexels.com/photos/2/basil.jpeg' };

  it.each([
    ['name: img onerror', { name: '<img src=x onerror=alert(1)>' }, 'name'],
    ['name: entity-encoded script', { name: '&lt;script&gt;alert(1)&lt;/script&gt;' }, 'name'],
    ['description: script', { description: "<script>alert('XSS')</script>" }, 'description'],
    ['description: svg onload', { description: 'fresh <svg/onload=alert(1)>' }, 'description'],
    ['unit: tag', { unit: '<b>kg</b>' }, 'unit'],
  ])('rejects %s with 400 and stores nothing', async (_label, override, field) => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await callRoute(createIngredient, { method: 'POST', cookie, formData: ingredientForm({ ...base, ...override }) });
    expect(res.status).toBe(400);
    expect(res.json.success).toBe(false);
    expect(res.json.errors[field]).toContain('HTML or script content is not allowed here');
    expect(uploadImage).not.toHaveBeenCalled();
    expect(await Ingredient.countDocuments()).toBe(0);
  });

  it('records the attempt as an xss security event', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ ...base, name: '<img src=x onerror=alert(1)>' }),
    });
    expect(res.status).toBe(400);
    const events = await SecurityEvent.find({ type: 'xss' }).lean();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ blocked: true, path: '/api/ingredients', payload: '<img src=x onerror=alert(1)>' });
    expect(events[0].details).toMatchObject({ layer: 'validation', fields: ['name'] });
  });

  it('still accepts ordinary names and descriptions with quotes, ampersands and percent signs', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const res = await callRoute(createIngredient, {
      method: 'POST',
      cookie,
      formData: ingredientForm({ ...base, name: `Tom & Jerry's "Hot" Sauce 5%`, description: 'Keep < 5C & use within 3 days > open' }),
    });
    expect(res.status).toBe(201);
    expect(res.json.data.ingredient).toMatchObject({ name: `Tom & Jerry's "Hot" Sauce 5%`, description: 'Keep < 5C & use within 3 days > open' });
  });
});

describe('seed endpoints are admin only', () => {
  it.each([
    ['POST /api/ingredients/seed', seedIngredients],
    ['POST /api/recipes/seed', seedRecipes],
    ['POST /api/seed', seedAll],
  ])('%s rejects anonymous and non-admin callers', async (_name, handler) => {
    const { cookie } = await createTestUser();
    expect((await callRoute(handler, { method: 'POST' })).status).toBe(401);
    expect((await callRoute(handler, { method: 'POST', cookie })).status).toBe(403);
    expect(await Ingredient.countDocuments()).toBe(0);
  });

  it('POST /api/ingredients/seed seeds the 45 store ingredients for an admin, idempotently', async () => {
    const { cookie } = await createTestUser({ role: 'admin' });
    const first = await callRoute(seedIngredients, { method: 'POST', url: '/api/ingredients/seed', cookie });
    expect(first.status).toBe(201);
    expect(first.json.data).toMatchObject({ created: 45, total: 45 });
    expect(await Ingredient.countDocuments()).toBe(45);

    const again = await callRoute(seedIngredients, { method: 'POST', url: '/api/ingredients/seed', cookie });
    expect(again.json.data).toMatchObject({ created: 0, skipped: 45 });
    expect(await Ingredient.countDocuments()).toBe(45);

    const forced = await callRoute(seedIngredients, { method: 'POST', url: '/api/ingredients/seed?force=true', cookie });
    expect(forced.json.data).toMatchObject({ created: 0, updated: 45 });
    expect(await Ingredient.countDocuments()).toBe(45);
  });
});
