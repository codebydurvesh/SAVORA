import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));
vi.mock('@/lib/ai', () => ({
  AiUnavailableError: class extends Error {},
  isAiConfigured: () => false,
  aiJSON: vi.fn(),
  scorePromptInjection: vi.fn(async () => ({ score: 0, flagged: false })),
}));

import type { Types } from 'mongoose';
import seedModule, { shoppingListSeedModule } from '@/lib/seed/modules/shopping-list';
import type { SeedContext } from '@/lib/seed/types';
import { Recipe } from '@/models/Recipe';
import { ShoppingList } from '@/models/ShoppingList';
import { createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

async function recipe(author: Types.ObjectId, title: string, ingredients: [string, string][], over: Record<string, unknown> = {}) {
  return Recipe.create({
    title,
    description: `${title}`,
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg', publicId: `p-${title}` },
    ingredients: ingredients.map(([name, quantity]) => ({ name, quantity })),
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    servings: 2,
    author,
    source: 'seed',
    dietTags: ['vegetarian'],
    allergens: [],
    ...over,
  });
}

async function ctxWith(opts: { demo: boolean; force?: boolean }) {
  const { user } = await createTestUser({ profile: { dietType: 'vegetarian', householdSize: 2 } });
  const log: string[] = [];
  const ctx = { force: !!opts.force, log: (m: string) => void log.push(m), users: { admin: null, demo: opts.demo ? user : null, system: user } } as unknown as SeedContext;
  return { ctx, user, log };
}

describe('shopping-list seed module', () => {
  it('is registered as order 70 with a default export', () => {
    expect(shoppingListSeedModule.order).toBe(70);
    expect(shoppingListSeedModule.name).toBe('shopping-list');
    expect(seedModule).toBe(shoppingListSeedModule);
  });

  it('skips (never throws) without a demo user', async () => {
    const { ctx } = await ctxWith({ demo: false });
    expect(await shoppingListSeedModule.run(ctx)).toBe('skipped');
  });

  it('skips when no recipe passes the demo constraints', async () => {
    const { ctx, user } = await ctxWith({ demo: true });
    await recipe(user._id, 'Chicken curry', [['Chicken', '500 g']], { dietTags: ['pescatarian'] });
    await recipe(user._id, 'Mushroom risotto', [['Mushroom', '300 g'], ['Basmati Rice', '200 g']]);
    await recipe(user._id, 'Peanut noodles', [['Noodles', '200 g']], { allergens: ['peanuts'] });
    expect(await shoppingListSeedModule.run(ctx)).toMatch(/^skipped/);
    expect(await ShoppingList.countDocuments()).toBe(0);
  });

  it('creates three demo lists through the engine, idempotently', async () => {
    const { ctx, user } = await ctxWith({ demo: true });
    await recipe(user._id, 'Dal Tadka', [['Toor Dal', '200 g'], ['Onion', '1 cup chopped'], ['Cumin seeds', '1 tsp'], ['Salt', 'to taste']]);
    await recipe(user._id, 'Palak Paneer', [['Paneer', '250 g'], ['Spinach', '300 g'], ['Onion', '1 medium'], ['Vegetable Oil', '2 tbsp']]);
    await recipe(user._id, 'Veg Pulao', [['Basmati Rice', '300 g'], ['Green Peas', '100 g']]);
    await recipe(user._id, 'Mushroom soup', [['Mushroom', '200 g']]);

    const summary = await shoppingListSeedModule.run(ctx);
    expect(summary).toContain('3 demo lists');
    const lists = await ShoppingList.find({ user: user._id }).lean();
    expect(lists).toHaveLength(3);
    expect(lists.every((l) => l.meta?.seed === true)).toBe(true);
    const byName = Object.fromEntries(lists.map((l) => [l.name, l]));

    const active = byName['Weekend Dal & Paneer'];
    expect(active.status).toBe('active');
    expect(active.budget).toBe(1500);
    expect(active.items.some((i) => i.addedBy === 'ai')).toBe(true);
    expect(active.items.some((i) => i.notes)).toBe(true);
    const buyable = active.items.filter((i) => !i.inPantry && !i.unquantified && i.addedBy === 'auto');
    const ticked = buyable.filter((i) => i.checked).length;
    expect(ticked).toBeGreaterThan(0);
    expect(ticked).toBeLessThan(buyable.length);
    expect(active.items.some((i) => /mushroom/i.test(i.name))).toBe(false);

    const done = byName["Last week's groceries"];
    expect(done.status).toBe('completed');
    expect(done.actualTotal).toBeGreaterThan(0);
    expect(done.actualTotal).toBeLessThan(done.totals.estimatedCost);
    expect(done.items.every((i) => i.checked)).toBe(true);

    expect(byName['Party snacks'].status).toBe('archived');
    expect(byName['Party snacks'].items.length).toBe(3);

    // idempotent: a second plain run changes nothing; --force rebuilds the same number of lists
    const ids = lists.map((l) => String(l._id)).sort();
    expect(await shoppingListSeedModule.run(ctx)).toContain('already present');
    expect((await ShoppingList.find({ user: user._id }).lean()).map((l) => String(l._id)).sort()).toEqual(ids);
    const forced = { ...ctx, force: true } as SeedContext;
    await shoppingListSeedModule.run(forced);
    const after = await ShoppingList.find({ user: user._id }).lean();
    expect(after).toHaveLength(3);
    expect(after.map((l) => String(l._id)).sort()).not.toEqual(ids);
  });

  it('never touches lists the user made themselves', async () => {
    const { ctx, user } = await ctxWith({ demo: true, force: true });
    await recipe(user._id, 'Dal Tadka', [['Toor Dal', '200 g']]);
    await ShoppingList.create({ user: user._id, name: 'My own list' });
    await shoppingListSeedModule.run(ctx);
    expect(await ShoppingList.countDocuments({ user: user._id, name: 'My own list' })).toBe(1);
    expect(await ShoppingList.countDocuments({ user: user._id })).toBe(4);
  });
});
