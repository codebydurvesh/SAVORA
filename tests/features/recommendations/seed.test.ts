import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));

import { Types } from 'mongoose';
import { GET as forYou } from '@/app/api/recommendations/for-you/route';
import { signAccessToken } from '@/lib/auth';
import { enrichRecipe } from '@/lib/food';
import { SYSTEM_USER_EMAIL } from '@/lib/constants';
import { coreSeedModule } from '@/lib/seed/modules/core';
import { recommendationsSeedModule } from '@/lib/seed/modules/recommendations';
import { runSeedModules } from '@/lib/seed/runner';
import type { SeedContext } from '@/lib/seed/types';
import { Recipe } from '@/models/Recipe';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import { User } from '@/models/User';
import { callRoute, setupTestDB } from '../../helpers';

setupTestDB();

const DAY = 86_400_000;
const personaIds = Array.from({ length: 12 }, (_, i) => new Types.ObjectId(`5eed${(i + 1).toString(16).padStart(20, '0')}`));

async function seedAll() {
  return runSeedModules([coreSeedModule, recommendationsSeedModule], { force: false });
}

describe('recommendations seed module', () => {
  it('seeds persona + demo interactions, preserving backdated timestamps', async () => {
    const results = await seedAll();
    expect(results.map((r) => r.error)).toEqual([undefined, undefined]);
    expect(results[1]).toMatchObject({ name: 'recommendations', order: 30 });

    const rows = await RecipeInteraction.find({ source: 'seed' }).lean();
    expect(rows.length).toBeGreaterThan(60);
    const oldest = Math.min(...rows.map((r) => new Date(r.createdAt).getTime()));
    expect(Date.now() - oldest).toBeGreaterThan(10 * DAY); // not overwritten with "now"

    const demo = await User.findOne({ email: 'demo@test.savora' });
    const mine = rows.filter((r) => String(r.user) === String(demo!._id));
    expect(mine.length).toBeGreaterThanOrEqual(7);
    const cook = mine.find((r) => r.type === 'cook');
    expect(cook).toBeTruthy();
    expect(Math.abs((Date.now() - new Date(cook!.createdAt).getTime()) / DAY - 3)).toBeLessThan(0.3);

    // persona ids are in Recipe.likes (bare ObjectIds, no User docs)
    expect(await Recipe.countDocuments({ likes: { $in: personaIds } })).toBeGreaterThan(5);
    expect(await User.countDocuments({ _id: { $in: personaIds } })).toBe(0);
  });

  it('demo storyline respects the demo constraints (vegetarian, no peanuts / mushrooms) except the one dismiss', async () => {
    await seedAll();
    const demo = await User.findOne({ email: 'demo@test.savora' });
    const mine = await RecipeInteraction.find({ user: demo!._id, source: 'seed' }).lean();
    for (const row of mine.filter((r) => r.type !== 'dismiss')) {
      const recipe = await Recipe.findById(row.recipe).lean();
      expect(recipe!.dietTags).toContain('vegetarian');
      expect(recipe!.allergens).not.toContain('peanuts');
      expect(recipe!.title).not.toMatch(/mushroom/i);
    }
    expect(mine.filter((r) => r.type === 'dismiss')).toHaveLength(1);
  });

  it('is idempotent: running twice leaves the same counts', async () => {
    await seedAll();
    const first = await RecipeInteraction.countDocuments({ source: 'seed' });
    const likes1 = await Recipe.countDocuments({ likes: { $in: personaIds } });
    await runSeedModules([recommendationsSeedModule], { force: false });
    expect(await RecipeInteraction.countDocuments({ source: 'seed' })).toBe(first);
    expect(await Recipe.countDocuments({ likes: { $in: personaIds } })).toBe(likes1);
  });

  it('never touches real (non-seed) interactions and skips cleanly without recipes or a demo user', async () => {
    const system = await User.create({ name: 'SAVORA Recipes', email: SYSTEM_USER_EMAIL, password: 'x'.repeat(24) });
    const bare: SeedContext = { force: false, log: () => undefined, users: { admin: null, demo: null, system } };
    expect(await recommendationsSeedModule.run(bare)).toBe('skipped'); // no recipes yet

    await runSeedModules([coreSeedModule], { force: false });
    const real = await RecipeInteraction.create({ user: system._id, recipe: (await Recipe.findOne())!._id, type: 'view', source: 'detail', dedupeKey: 'v1' });
    const summary = await recommendationsSeedModule.run(bare); // demo user missing: persona data only
    expect(summary).toMatch(/12 personas/);
    expect(await RecipeInteraction.findById(real._id)).toBeTruthy();
  });

  it('gives the demo user a non-empty, constraint-safe feed even on the tiny core catalogue', async () => {
    await seedAll();
    const feed = await demoFeed();
    expect(feed.meta.tier).toMatch(/sparse|warm/);
    expect(feed.items.length).toBeGreaterThanOrEqual(4); // favourites backfill the few unseen vegetarian recipes
    for (const i of feed.items) expect(i.recipe.title).not.toMatch(/chicken|beef|shrimp|mushroom|carbonara|tikka/i);
    expect(feed.items.map((i) => i.recipe.title).join('|')).not.toMatch(/beef tacos/i); // the dismissed one stays hidden
    // whatever the demo user's favourites are (the core seed picks profile-safe ones), chicken / egg must never define her taste
    const reasons = feed.items.flatMap((i) => i.reasons.map((r) => r.text)).join(' | ');
    expect(reasons).not.toMatch(/\b(chicken|eggs?|beef|shrimp|bacon)\b/i);
  });

  it('with a bigger vegetarian catalogue the feed is explainable (content / collaborative reasons)', async () => {
    await runSeedModules([coreSeedModule], { force: false });
    const system = await User.findOne({ email: SYSTEM_USER_EMAIL });
    const veg = [
      ['Palak Paneer', ['Spinach', 'Paneer', 'Cream', 'Garam masala']],
      ['Paneer Bhurji', ['Paneer', 'Onion', 'Tomato', 'Garam masala']],
      ['Dal Tadka', ['Toor dal', 'Tomato', 'Cumin seeds', 'Garlic']],
      ['Aloo Matar', ['Potato', 'Green peas', 'Tomato', 'Garam masala']],
      ['Vegetable Pulao', ['Basmati rice', 'Carrot', 'Green peas', 'Cumin seeds']],
      ['Tomato Soup', ['Tomato', 'Cream', 'Garlic', 'Basil']],
    ] as const;
    for (const [title, ings] of veg) {
      const e = enrichRecipe({ ingredients: ings.map((name) => ({ name, quantity: '1 cup' })), servings: 2 });
      await Recipe.create({ title, description: `${title} - test`, image: { url: 'https://images.pexels.com/photos/1/x.jpeg' }, ingredients: e.ingredients, steps: [{ stepNumber: 1, instruction: 'Cook it.' }], servings: 2, author: system!._id, source: 'seed', allergens: e.allergens, dietTags: e.dietTags, prepTime: 10, cookTime: 20 });
    }
    await runSeedModules([recommendationsSeedModule], { force: false });
    const feed = await demoFeed();
    // 6 new veg recipes + the unseen core ones; the demo user's 4 profile-safe favourites are already saved, so they are not suggested
    expect(feed.items.length).toBeGreaterThanOrEqual(6);
    for (const i of feed.items) {
      expect(i.recipe.title).not.toMatch(/chicken|beef|shrimp|mushroom|carbonara|tikka/i);
      expect(i.reasons.length).toBeGreaterThan(0);
    }
    const kinds = new Set(feed.items.flatMap((i) => i.reasons.map((r) => r.kind)));
    expect(kinds.has('content') || kinds.has('cf')).toBe(true);
  });
});

async function demoFeed() {
  const demo = await User.findOne({ email: 'demo@test.savora' });
  const token = await signAccessToken({ sub: String(demo!._id), role: demo!.role, tv: demo!.tokenVersion ?? 0 });
  const res = await callRoute(forYou, { cookie: `savora_at=${token}`, url: '/api/recommendations/for-you?limit=12' });
  expect(res.status).toBe(200);
  return res.json.data as { items: { recipe: { title: string }; reasons: { kind: string; text: string }[] }[]; meta: { tier: string } };
}
