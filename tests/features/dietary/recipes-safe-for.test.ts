import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { Types } from 'mongoose';
import { GET as listRecipes } from '@/app/api/recipes/route';
import { enrichRecipe } from '@/lib/food/enrich';
import { Recipe } from '@/models/Recipe';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const author = new Types.ObjectId();

async function recipe(title: string, ingredients: { name: string; quantity: string }[]) {
  const e = enrichRecipe({ ingredients, servings: 2 });
  return Recipe.create({
    title,
    description: `${title} description`,
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
    ingredients: e.ingredients,
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    servings: 2,
    category: 'Dinner',
    author,
    source: 'seed',
    allergens: e.allergens,
    dietTags: e.dietTags,
    nutrition: e.nutrition,
  });
}

async function seedCatalogue() {
  await recipe('Dal Tadka', [
    { name: 'Toor dal', quantity: '1 cup' },
    { name: 'Turmeric', quantity: '1 tsp' },
    { name: 'Onion', quantity: '1' },
  ]);
  await recipe('Peanut Chutney', [
    { name: 'Roasted peanuts', quantity: '1 cup' },
    { name: 'Green chilli', quantity: '2' },
  ]);
  await recipe('Chicken Curry', [
    { name: 'Chicken breast', quantity: '500 g' },
    { name: 'Onion', quantity: '2' },
  ]);
  await recipe('Mushroom Stir Fry', [
    { name: 'Button mushroom', quantity: '200 g' },
    { name: 'Capsicum', quantity: '1' },
  ]);
  await recipe('Veg Pulao', [
    { name: 'Basmati rice', quantity: '1 cup' },
    { name: 'Carrot', quantity: '1' },
  ]);
}

const titles = (json: { data: { recipes: { title: string }[] } }) => json.data.recipes.map((r) => r.title).sort();
const ALL = ['Chicken Curry', 'Dal Tadka', 'Mushroom Stir Fry', 'Peanut Chutney', 'Veg Pulao'];

describe('GET /api/recipes?safeFor=me', () => {
  it('stays public: guests browse anonymously and `safeFor=me` is ignored for them', async () => {
    await seedCatalogue();
    const plain = await callRoute(listRecipes, { url: '/api/recipes' });
    expect(plain.status).toBe(200);
    expect(titles(plain.json)).toEqual(ALL);

    const guest = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me' });
    expect(guest.status).toBe(200);
    expect(titles(guest.json)).toEqual(ALL);
    expect(guest.json.data.pagination.total).toBe(ALL.length);
  });

  it('an invalid or expired session on a public list degrades to guest instead of 401', async () => {
    await seedCatalogue();
    const res = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me', cookie: 'savora_at=not-a-real-token' });
    expect(res.status).toBe(200);
    expect(titles(res.json)).toEqual(ALL);
  });

  it('rejects unknown safeFor values', async () => {
    const res = await callRoute(listRecipes, { url: '/api/recipes?safeFor=everyone' });
    expect(res.status).toBe(400);
  });

  it('a pristine profile has nothing to filter on, so everything is listed', async () => {
    await seedCatalogue();
    const { cookie } = await createTestUser();
    const res = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me', cookie });
    expect(res.status).toBe(200);
    expect(titles(res.json)).toEqual(ALL);
  });

  it('hides recipes with the allergen, breaking the diet, or containing a disliked ingredient', async () => {
    await seedCatalogue();
    const { cookie } = await createTestUser({
      profile: { dietType: 'vegetarian', allergens: ['peanuts'], dislikedIngredients: ['mushroom'] },
    });

    const safe = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me', cookie });
    expect(safe.status).toBe(200);
    expect(titles(safe.json)).toEqual(['Dal Tadka', 'Veg Pulao']);
    // pagination reflects the filtered set, not the whole catalogue
    expect(safe.json.data.pagination).toMatchObject({ total: 2, pages: 1 });

    // without the flag the same user still sees everything
    const all = await callRoute(listRecipes, { url: '/api/recipes', cookie });
    expect(titles(all.json)).toEqual(ALL);
  });

  it('combines with the normal filters (AND) and with pagination', async () => {
    await seedCatalogue();
    const { cookie } = await createTestUser({ profile: { dietType: 'vegetarian', allergens: ['peanuts'] } });

    const searched = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me&search=dal', cookie });
    expect(titles(searched.json)).toEqual(['Dal Tadka']);

    // vegetarian + peanut-free: Dal Tadka, Mushroom Stir Fry, Veg Pulao
    const page1 = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me&limit=2&page=1', cookie });
    expect(page1.json.data.recipes).toHaveLength(2);
    expect(page1.json.data.pagination).toMatchObject({ total: 3, pages: 2 });
  });

  it('never lists a recipe that lacks allergen / diet tags as safe', async () => {
    await seedCatalogue();
    await Recipe.create({
      title: 'Untagged Legacy Recipe',
      description: 'No analysis stored',
      image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
      ingredients: [{ name: 'Rice', quantity: '1 cup' }],
      steps: [{ stepNumber: 1, instruction: 'Cook.' }],
      servings: 1,
      category: 'Dinner',
      author,
    });
    await Recipe.collection.updateOne({ title: 'Untagged Legacy Recipe' }, { $unset: { allergens: '', dietTags: '' } });
    const { cookie } = await createTestUser({ profile: { allergens: ['peanuts'] } });
    const res = await callRoute(listRecipes, { url: '/api/recipes?safeFor=me', cookie });
    expect(titles(res.json)).not.toContain('Untagged Legacy Recipe');
    expect(titles(res.json)).toContain('Dal Tadka');
  });
});
