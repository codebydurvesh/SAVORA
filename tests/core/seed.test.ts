import { describe, expect, it, vi } from 'vitest';

// The food knowledge base is owned elsewhere - the seed only needs enrichRecipe's contract.
vi.mock('@/lib/food', () => {
  const zero = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
  return {
    enrichRecipe: vi.fn((r: { ingredients: { name: string; quantity: string }[]; servings: number }) => ({
      ingredients: r.ingredients.map((i) => ({ ...i, amount: 1, unit: 'cup', grams: 100, foodId: 'seed-food' })),
      nutrition: { perServing: { ...zero, calories: 300 }, total: { ...zero, calories: 300 * r.servings }, coverage: 0.9, computedAt: new Date() },
      allergens: ['gluten'],
      dietTags: ['vegetarian'],
      estimatedCost: { total: 60, perServing: 60 / Math.max(1, r.servings), currency: 'INR' },
    })),
  };
});

import { coreSeedModule } from '@/lib/seed/modules/core';
import { runSeedModules } from '@/lib/seed/runner';
import { ingredientSeedData } from '@/lib/seed/data/ingredients';
import { recipeSeedData } from '@/lib/seed/data/recipes';
import { recipeImageUrl } from '@/lib/seed/recipe-image';
import { verifyPassword } from '@/lib/auth';
import { SYSTEM_USER_EMAIL } from '@/lib/constants';
import { Ingredient } from '@/models/Ingredient';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import type { SeedModule } from '@/lib/seed/types';
import { setupTestDB } from '../helpers';

setupTestDB();

describe('seed data (ported from the old controllers)', () => {
  it('has every ingredient and recipe', () => {
    expect(ingredientSeedData).toHaveLength(45);
    expect(recipeSeedData).toHaveLength(18);
    expect(new Set(ingredientSeedData.map((i) => i.name)).size).toBe(45);
    expect(new Set(recipeSeedData.map((r) => r.title)).size).toBe(18);
    // ingredient photos are local files too (/images/ingredients/<name-slug>.jpg; files are checked in ingredient-images.test.ts)
    for (const i of ingredientSeedData) expect(i.image.url).toMatch(/^\/images\/ingredients\/[a-z0-9-]+\.jpg$/);
    for (const r of recipeSeedData) {
      expect(r.image.url).toBe(recipeImageUrl(r.title)); // /images/recipes/<title-slug>.jpg (files are checked in recipe-images.test.ts)
      expect(r.ingredients.length).toBeGreaterThan(0);
      expect(r.steps.length).toBeGreaterThan(0);
    }
  });
});

describe('core seed module', () => {
  it('seeds users, store ingredients and enriched recipes', async () => {
    const results = await runSeedModules([coreSeedModule], { force: false });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ name: 'core', order: 0 });
    expect(results[0].error).toBeUndefined();

    // users
    const admin = await User.findOne({ email: 'admin@test.savora' }).select('+password');
    expect(admin?.role).toBe('admin');
    expect(await verifyPassword('AdminPassword123!', admin!.password)).toBe(true);

    const demo = await User.findOne({ email: 'demo@test.savora' });
    expect(demo?.role).toBe('user');
    expect(demo?.profile.dietType).toBe('vegetarian');
    expect(demo?.profile.allergens).toContain('peanuts');
    expect(demo?.profile.dailyCalorieTarget).toBe(1900);
    expect(demo?.profile.macroTargets?.proteinG).toBe(95);
    expect(demo?.favorites.length).toBeGreaterThan(0);
    // favourites must pass the demo profile (vegetarian, no peanuts, no mushroom): no chicken / egg picks
    const favTitles = (await Recipe.find({ _id: { $in: demo!.favorites } }).select('title').lean()).map((r) => r.title).sort();
    expect(favTitles).toEqual(['Caprese Sandwich', 'Greek Salad', 'Vegetable Stir Fry', 'Veggie Buddha Bowl']);

    const system = await User.findOne({ email: SYSTEM_USER_EMAIL }).select('+password');
    expect(system).toBeTruthy();
    expect(system?.password).not.toBe('');

    // store + recipes
    expect(await Ingredient.countDocuments()).toBe(45);
    expect(await Recipe.countDocuments()).toBe(18);
    const recipe = await Recipe.findOne({ title: 'Classic Pancakes' });
    expect(recipe).toMatchObject({ source: 'seed', allergens: ['gluten'], dietTags: ['vegetarian'] });
    expect(String(recipe?.author)).toBe(String(system?._id));
    expect(recipe?.ingredients[0].foodId).toBe('seed-food');
    expect(recipe?.nutrition?.perServing.calories).toBe(300);
    expect(recipe?.image.publicId).toBe('sample-pancakes'); // image data kept verbatim
  });

  it('is idempotent', async () => {
    await runSeedModules([coreSeedModule], { force: false });
    const ids = (await Recipe.find().select('_id').lean()).map((r) => String(r._id)).sort();

    await runSeedModules([coreSeedModule], { force: false });
    expect(await Ingredient.countDocuments()).toBe(45);
    expect(await Recipe.countDocuments()).toBe(18);
    expect(await User.countDocuments()).toBe(3);
    expect((await Recipe.find().select('_id').lean()).map((r) => String(r._id)).sort()).toEqual(ids);
  });

  it('--force re-seeds content, keeps ids, likes and comments, and resets seed user passwords', async () => {
    await runSeedModules([coreSeedModule], { force: false });
    const admin = await User.findOne({ email: 'admin@test.savora' });
    const pancakes = await Recipe.findOne({ title: 'Classic Pancakes' });
    pancakes!.likes.push(admin!._id);
    pancakes!.description = 'tampered';
    await pancakes!.save();
    await Ingredient.updateOne({ name: 'Tomatoes' }, { pricePerUnit: 9999 });
    await User.updateOne({ _id: admin!._id }, { password: 'x' }); // bypasses hashing hook on purpose
    // an older seed run left the demo user with non-vegetarian favourites
    const chicken = await Recipe.findOne({ title: 'Grilled Chicken Caesar Salad' });
    await User.updateOne({ email: 'demo@test.savora' }, { favorites: [chicken!._id, pancakes!._id] });

    await runSeedModules([coreSeedModule], { force: true });

    const demoAfter = await User.findOne({ email: 'demo@test.savora' });
    const favTitles = (await Recipe.find({ _id: { $in: demoAfter!.favorites } }).select('title').lean()).map((r) => r.title).sort();
    expect(favTitles).toEqual(['Caprese Sandwich', 'Greek Salad', 'Vegetable Stir Fry', 'Veggie Buddha Bowl']);

    const after = await Recipe.findOne({ title: 'Classic Pancakes' });
    expect(String(after!._id)).toBe(String(pancakes!._id));
    expect(after!.description).not.toBe('tampered');
    expect(after!.likes).toHaveLength(1);
    expect((await Ingredient.findOne({ name: 'Tomatoes' }))?.pricePerUnit).toBe(40);
    expect(await Recipe.countDocuments()).toBe(18);

    const adminAfter = await User.findOne({ email: 'admin@test.savora' }).select('+password');
    expect(await verifyPassword('AdminPassword123!', adminAfter!.password)).toBe(true);
    expect(adminAfter!.tokenVersion).toBe(1);
  });

  it('does not touch recipes written by users when re-seeding', async () => {
    await runSeedModules([coreSeedModule], { force: false });
    const admin = await User.findOne({ email: 'admin@test.savora' });
    await Recipe.create({
      title: 'Classic Pancakes', // same title, but a user recipe
      description: 'mine',
      image: { url: 'https://example.com/x.jpg' },
      ingredients: [{ name: 'Flour', quantity: '1 cup' }],
      steps: [{ stepNumber: 1, instruction: 'Cook' }],
      author: admin!._id,
      source: 'user',
    });
    await runSeedModules([coreSeedModule], { force: true });
    expect(await Recipe.countDocuments()).toBe(19);
    expect((await Recipe.findOne({ source: 'user' }))?.description).toBe('mine');
  });
});

describe('runSeedModules', () => {
  it('runs modules in ascending order, hands them the users, and survives a failing module', async () => {
    const calls: string[] = [];
    const mk = (name: string, order: number, fail = false): SeedModule => ({
      name,
      order,
      async run(ctx) {
        calls.push(name);
        expect(ctx.users.system.email).toBe(SYSTEM_USER_EMAIL);
        expect(ctx.users.admin?.role).toBe('admin');
        expect(ctx.users.demo?.email).toBe('demo@test.savora');
        expect(ctx.force).toBe(false);
        if (fail) throw new Error('boom');
        return `${name} done`;
      },
    });

    const results = await runSeedModules([mk('late', 50), mk('broken', 20, true), mk('early', 10)], { force: false });
    expect(calls).toEqual(['early', 'broken', 'late']);
    expect(results.map((r) => r.name)).toEqual(['early', 'broken', 'late']);
    expect(results[1]).toMatchObject({ summary: 'failed', error: 'boom' });
    expect(results[2].summary).toBe('late done');
  });

  it('skips the admin and demo users when the SEED_* env vars are missing', async () => {
    const saved = { ...process.env };
    delete process.env.SEED_ADMIN_EMAIL;
    delete process.env.SEED_DEMO_PASSWORD;
    try {
      let seen: { admin: unknown; demo: unknown } | null = null;
      await runSeedModules(
        [
          {
            name: 'probe',
            order: 1,
            async run(ctx) {
              seen = { admin: ctx.users.admin, demo: ctx.users.demo };
              return 'ok';
            },
          },
        ],
        {}
      );
      expect(seen).toEqual({ admin: null, demo: null });
      expect(await User.countDocuments()).toBe(1); // only the system user
    } finally {
      process.env = saved;
    }
  });
});
