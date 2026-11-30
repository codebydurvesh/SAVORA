/**
 * Models created by the foundation agent: PantryItem, MealPlan, ShoppingList, AiCache, AiUsageLog.
 * Runs against the in-memory MongoDB (tests/setup/db.ts).
 */
import mongoose, { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { AiCache } from '@/models/AiCache';
import { AiUsageLog } from '@/models/AiUsageLog';
import { MealPlan } from '@/models/MealPlan';
import { PantryItem } from '@/models/PantryItem';
import { ShoppingList } from '@/models/ShoppingList';
import { setupTestDB } from '../helpers';

setupTestDB();
const user = new Types.ObjectId();
const tomorrow = new Date(Date.now() + 86_400_000);

describe('PantryItem', () => {
  it('applies defaults', async () => {
    const item = await PantryItem.create({ user, name: 'Paneer', foodId: 'paneer', quantity: 200, unit: 'g', expiresAt: tomorrow });
    expect(item).toMatchObject({ category: 'other', location: 'pantry', opened: false, status: 'active' });
    expect(item.purchasedAt).toBeInstanceOf(Date);
    expect(item.createdAt).toBeInstanceOf(Date);
    expect(item.price).toBeUndefined();
  });

  it('validates required fields, enums and ranges', async () => {
    await expect(PantryItem.create({ user, name: 'x' })).rejects.toThrow(/Expiry date/);
    await expect(PantryItem.create({ name: 'x', expiresAt: tomorrow })).rejects.toThrow(/user/);
    await expect(PantryItem.create({ user, expiresAt: tomorrow })).rejects.toThrow(/Item name/);
    await expect(PantryItem.create({ user, name: 'x', expiresAt: tomorrow, status: 'eaten' })).rejects.toThrow();
    await expect(PantryItem.create({ user, name: 'x', expiresAt: tomorrow, location: 'garage' })).rejects.toThrow();
    await expect(PantryItem.create({ user, name: 'x', expiresAt: tomorrow, price: -1 })).rejects.toThrow();
    await expect(PantryItem.create({ user, name: 'x', expiresAt: tomorrow, quantity: -1 })).rejects.toThrow();
  });

  it('tracks consumption / waste fields', async () => {
    const item = await PantryItem.create({ user, name: 'Milk', expiresAt: tomorrow });
    item.status = 'wasted';
    item.wastedAt = new Date();
    item.wasteReason = 'expired before use';
    await item.save();
    const found = await PantryItem.findById(item._id).lean();
    expect(found).toMatchObject({ status: 'wasted', wasteReason: 'expired before use' });
  });

  it('indexes user, expiresAt and the compound expiry query', async () => {
    await PantryItem.init();
    const keys = (await PantryItem.collection.indexes()).map((i) => Object.keys(i.key).join(','));
    expect(keys).toEqual(expect.arrayContaining(['user', 'expiresAt', 'user,status,expiresAt']));
  });
});

describe('MealPlan', () => {
  it('applies defaults and zeroed nutrition', async () => {
    const plan = await MealPlan.create({ user, name: 'Week 1', weekStart: new Date('2026-01-05') });
    expect(plan).toMatchObject({ dietType: 'none', generatedBy: 'manual', status: 'draft' });
    expect(plan.budget).toMatchObject({ weekly: 0, currency: 'INR' });
    expect(plan.targets).toMatchObject({ calories: 0, protein: 0, carbs: 0, fat: 0 });
    expect(plan.totals.cost).toBe(0);
    expect(plan.totals.nutrition.calories).toBe(0);
    expect(plan.days).toHaveLength(0);
  });

  it('stores days and meals with recipes, custom titles and nutrition', async () => {
    const recipe = new Types.ObjectId();
    const plan = await MealPlan.create({
      user,
      name: 'Plan',
      weekStart: new Date('2026-01-05'),
      budget: { weekly: 1500 },
      targets: { calories: 2000, protein: 100, carbs: 250, fat: 70 },
      days: [
        {
          date: new Date('2026-01-05'),
          dayIndex: 0,
          meals: [
            { slot: 'breakfast', recipe, servings: 2, estimatedCost: 60, nutrition: { calories: 400, protein: 12 } },
            { slot: 'snack', customTitle: 'Fruit', servings: 1 },
          ],
        },
      ],
      totals: { cost: 60, nutrition: { calories: 400 } },
      generatedBy: 'optimizer',
      status: 'active',
    });
    const found = await MealPlan.findById(plan._id).lean();
    expect(found!.days[0].meals).toHaveLength(2);
    expect(found!.days[0].meals[0]).toMatchObject({ slot: 'breakfast', servings: 2, estimatedCost: 60 });
    expect(String(found!.days[0].meals[0].recipe)).toBe(String(recipe));
    expect(found!.days[0].meals[0].nutrition).toMatchObject({ calories: 400, protein: 12, fat: 0 });
    expect(found!.days[0].meals[1]).toMatchObject({ customTitle: 'Fruit', estimatedCost: 0 });
    expect(found!.budget).toMatchObject({ weekly: 1500, currency: 'INR' });
    expect(found!.generatedBy).toBe('optimizer');
  });

  it('validates slots, day indexes, enums and currency', async () => {
    const mk = (days: unknown, extra: Record<string, unknown> = {}) =>
      MealPlan.create({ user, name: 'p', weekStart: new Date(), days, ...extra });
    await expect(mk([{ date: new Date(), dayIndex: 7, meals: [] }])).rejects.toThrow();
    await expect(mk([{ date: new Date(), dayIndex: -1, meals: [] }])).rejects.toThrow();
    await expect(mk([{ date: new Date(), dayIndex: 0, meals: [{ slot: 'brunch' }] }])).rejects.toThrow();
    await expect(mk([], { status: 'deleted' })).rejects.toThrow();
    await expect(mk([], { generatedBy: 'magic' })).rejects.toThrow();
    await expect(mk([], { budget: { weekly: 10, currency: 'USD' } })).rejects.toThrow();
    await expect(MealPlan.create({ user, weekStart: new Date() })).rejects.toThrow(/Plan name/);
  });

  it('indexes the weekly lookup', async () => {
    await MealPlan.init();
    const keys = (await MealPlan.collection.indexes()).map((i) => Object.keys(i.key).join(','));
    expect(keys).toEqual(expect.arrayContaining(['user', 'user,weekStart']));
  });
});

describe('ShoppingList', () => {
  it('applies defaults (manual source, empty items, active)', async () => {
    const list = await ShoppingList.create({ user, name: 'Groceries' });
    expect(list.source.type).toBe('manual');
    expect(list.items).toHaveLength(0);
    expect(list.status).toBe('active');
    expect(list.totals).toMatchObject({ estimatedCost: 0, itemCount: 0 });
  });

  it('stores items with defaults and links', async () => {
    const mealPlan = new Types.ObjectId();
    const recipe = new Types.ObjectId();
    const store = new Types.ObjectId();
    const list = await ShoppingList.create({
      user,
      name: 'From plan',
      source: { type: 'meal_plan', mealPlan, recipes: [recipe] },
      items: [
        { name: 'Paneer', foodId: 'paneer', quantity: 400, unit: 'g', aisle: 'Dairy & Eggs', estimatedCost: 160, inPantry: true, addedBy: 'auto', storeIngredient: store },
        { name: 'Salt' },
      ],
      totals: { estimatedCost: 160, itemCount: 2 },
    });
    const found = await ShoppingList.findById(list._id).lean();
    expect(found!.source.type).toBe('meal_plan');
    expect(String(found!.source.mealPlan)).toBe(String(mealPlan));
    expect(found!.source.recipes).toHaveLength(1);
    expect(found!.items[0]).toMatchObject({ name: 'Paneer', aisle: 'Dairy & Eggs', checked: false, inPantry: true, addedBy: 'auto' });
    expect(String(found!.items[0].storeIngredient)).toBe(String(store));
    expect(found!.items[1]).toMatchObject({ quantity: 1, unit: 'piece', aisle: 'Other', checked: false, inPantry: false, addedBy: 'user', estimatedCost: 0 });
    expect(found!.items[1]._id).toBeDefined(); // items are individually addressable
  });

  it('validates enums and required names', async () => {
    await expect(ShoppingList.create({ user, name: 'x', source: { type: 'telepathy' } })).rejects.toThrow();
    await expect(ShoppingList.create({ user, name: 'x', status: 'lost' })).rejects.toThrow();
    await expect(ShoppingList.create({ user, name: 'x', items: [{ name: 'y', addedBy: 'robot' }] })).rejects.toThrow();
    await expect(ShoppingList.create({ user, name: 'x', items: [{ quantity: 2 }] })).rejects.toThrow(/Item name/);
    await expect(ShoppingList.create({ user })).rejects.toThrow(/List name/);
  });
});

describe('AiCache / AiUsageLog', () => {
  it('AiCache enforces a unique key and requires expiresAt', async () => {
    await AiCache.init();
    await AiCache.create({ key: 'k1', feature: 'f', response: { a: 1 }, expiresAt: tomorrow });
    await expect(AiCache.create({ key: 'k1', feature: 'f', response: {}, expiresAt: tomorrow })).rejects.toThrow(/duplicate key|E11000/);
    await expect(AiCache.create({ key: 'k2', feature: 'f', response: {} })).rejects.toThrow();
  });

  it('AiUsageLog applies defaults and truncates nothing silently beyond maxlength', async () => {
    const row = await AiUsageLog.create({ feature: 'f' });
    expect(row).toMatchObject({ model: '', promptTokens: 0, completionTokens: 0, latencyMs: 0, cached: false, ok: true });
    await expect(AiUsageLog.create({ feature: 'f', error: 'x'.repeat(301) })).rejects.toThrow();
    await expect(AiUsageLog.create({ model: 'm' })).rejects.toThrow();
  });
});

describe('hot-reload safe exports', () => {
  it('re-importing a model module returns the SAME registered model (no OverwriteModelError)', async () => {
    const before = mongoose.models.PantryItem;
    expect(before).toBe(PantryItem);
    vi.resetModules();
    const again = await import('@/models/PantryItem');
    expect(again.PantryItem).toBe(before);
    const mealAgain = await import('@/models/MealPlan');
    expect(mealAgain.MealPlan).toBe(mongoose.models.MealPlan);
    const listAgain = await import('@/models/ShoppingList');
    expect(listAgain.ShoppingList).toBe(mongoose.models.ShoppingList);
    expect(Object.keys(mongoose.models)).toEqual(expect.arrayContaining(['PantryItem', 'MealPlan', 'ShoppingList', 'AiCache', 'AiUsageLog']));
  });
});
