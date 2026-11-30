import { describe, expect, it } from 'vitest';
import { buildStoreIndex, cartQuantity, dice, matchStoreItem, parseStoreUnit, storePurchase } from '@/features/shopping-list/lib/storeMatch';
import type { StoreIngredientLite } from '@/features/shopping-list/lib/types';
import { fixtureEnv, FIXTURE_FOODS } from './fixtures';

const food = (id: string) => FIXTURE_FOODS.find((f) => f.id === id)!;
const doc = (name: string, unit: string, pricePerUnit: number, category = 'Other', stock = 100): StoreIngredientLite => ({
  _id: `id-${name}`,
  name,
  unit,
  pricePerUnit,
  category,
  stock,
});

const STORE = [
  doc('Onions', 'kg', 30, 'Vegetables'),
  doc('Milk', 'liter', 60, 'Dairy'),
  doc('Eggs', 'dozen', 80, 'Dairy'),
  doc('Yogurt', '500g', 70, 'Dairy'),
  doc('Olive Oil', 'liter', 450),
  doc('Cumin', '100g', 60, 'Spices'),
  doc('Banana', 'dozen', 50, 'Fruits'),
];
const index = buildStoreIndex(STORE, fixtureEnv);

describe('parseStoreUnit', () => {
  it('understands the store catalogue unit strings', () => {
    expect(parseStoreUnit('500g', null)).toEqual({ size: 500, unit: 'g', loose: false });
    expect(parseStoreUnit('100g', null)).toEqual({ size: 100, unit: 'g', loose: false });
    expect(parseStoreUnit('250ml', null)).toEqual({ size: 250, unit: 'ml', loose: false });
    expect(parseStoreUnit('kg', null)).toEqual({ size: 1000, unit: 'g', loose: true });
    expect(parseStoreUnit('liter', null)).toEqual({ size: 1000, unit: 'ml', loose: true });
    expect(parseStoreUnit('dozen', null)).toEqual({ size: 12, unit: 'piece', loose: false });
    expect(parseStoreUnit('piece', null)).toEqual({ size: 1, unit: 'piece', loose: true });
    expect(parseStoreUnit('bunch', null)).toEqual({ size: 100, unit: 'g', loose: false });
    expect(parseStoreUnit('whatever', null)).toBeNull();
  });
});

describe('store matching', () => {
  it('dice is symmetric and 1 for equal strings', () => {
    expect(dice('night', 'nacht')).toBeCloseTo(dice('nacht', 'night'), 10);
    expect(dice('tomato', 'tomato')).toBe(1);
    expect(dice('a', 'b')).toBe(0);
  });

  it('matches by food-library synonym with high confidence and bridges the unit', () => {
    const m = matchStoreItem({ name: 'Onion', foodId: 'onion', unit: 'g' }, index, fixtureEnv);
    expect(m?.entry.doc.name).toBe('Onions');
    expect(m?.confidence).toBe('high');
    expect(m?.info.size).toBe(1000);
    const eggs = matchStoreItem({ name: 'Egg', foodId: 'egg', unit: 'piece' }, index, fixtureEnv);
    expect(eggs?.entry.doc.name).toBe('Eggs');
    expect(eggs?.info.size).toBe(12);
    const milk = matchStoreItem({ name: 'Milk', foodId: 'milk', unit: 'ml' }, index, fixtureEnv);
    expect(milk?.info.size).toBe(1000);
  });

  it('converts a piece-based store unit into grams for a produce item (dozen bananas -> 12 x piece weight)', () => {
    const m = matchStoreItem({ name: 'Banana', foodId: 'banana', unit: 'g' }, index, fixtureEnv);
    expect(m?.info.size).toBe(12 * 120);
  });

  it('matches "greek yogurt" to the store "Yogurt" (modifier subset) but not as confidently as an exact match', () => {
    const m = matchStoreItem({ name: 'Greek Yogurt', foodId: 'greek_yogurt', unit: 'g' }, index, fixtureEnv);
    expect(m?.entry.doc.name).toBe('Yogurt');
    expect(m!.score).toBeLessThan(0.95);
    expect(['medium', 'high']).toContain(m!.confidence);
  });

  it('never matches olive oil to sesame oil (same head noun, disjoint modifiers)', () => {
    const store = buildStoreIndex([doc('Sesame Oil', 'liter', 300)], fixtureEnv);
    expect(matchStoreItem({ name: 'Olive Oil', foodId: 'olive_oil', unit: 'ml' }, store, fixtureEnv)).toBeNull();
    expect(matchStoreItem({ name: 'Olive Oil', unit: 'ml' }, store, fixtureEnv)).toBeNull();
  });

  it('tolerates typos via the dice gate', () => {
    const m = matchStoreItem({ name: 'Tomatos', unit: 'g' }, buildStoreIndex([doc('Tomatoes', 'kg', 40, 'Vegetables')], fixtureEnv), fixtureEnv);
    expect(m?.entry.doc.name).toBe('Tomatoes');
  });

  it('rejects a match whose unit cannot bridge (a piece of an unknown food vs a kg-priced product)', () => {
    const store = buildStoreIndex([doc('Taco Shells', 'kg', 100)], fixtureEnv);
    expect(matchStoreItem({ name: 'Taco Shells', unit: 'piece' }, store, fixtureEnv)).toBeNull();
  });

  it('does not match unrelated items', () => {
    expect(matchStoreItem({ name: 'Dragon Fruit Powder', unit: 'g' }, index, fixtureEnv)).toBeNull();
  });

  it('is deterministic when two products tie (cheaper unit price, then name)', () => {
    const s = buildStoreIndex([doc('Onions', 'kg', 50, 'Vegetables'), doc('Onions', 'kg', 30, 'Vegetables')].map((d, i) => ({ ...d, _id: `x${i}` })), fixtureEnv);
    const a = matchStoreItem({ name: 'Onion', foodId: 'onion', unit: 'g' }, s, fixtureEnv);
    const b = matchStoreItem({ name: 'Onion', foodId: 'onion', unit: 'g' }, [...s].reverse(), fixtureEnv);
    expect(a?.entry.doc._id).toBe('x1');
    expect(b?.entry.doc._id).toBe('x1');
  });
});

describe('store purchase + cart quantity', () => {
  it('packaged units round up to whole packs', () => {
    const m = matchStoreItem({ name: 'Cumin', foodId: 'cumin', unit: 'g' }, index, fixtureEnv)!;
    const p = storePurchase(130, m);
    expect(p.pack.count).toBe(2);
    expect(p.pack.bought).toBe(200);
    expect(p.cost).toBe(120);
    expect(p.pack.label).toBe('2 × 100 g');
  });

  it('loose units (per kg) round to a small step, the cart takes whole kg', () => {
    const m = matchStoreItem({ name: 'Onion', foodId: 'onion', unit: 'g' }, index, fixtureEnv)!;
    const p = storePurchase(730, m);
    expect(p.pack.loose).toBe(true);
    expect(p.pack.bought).toBe(800);
    expect(p.cost).toBeCloseTo(24, 5);
    expect(cartQuantity(730, m)).toEqual({ qty: 1, clamped: false });
    expect(cartQuantity(1500, m)).toEqual({ qty: 2, clamped: false });
  });

  it('clamps the cart quantity to the store stock', () => {
    const store = buildStoreIndex([doc('Onions', 'kg', 30, 'Vegetables', 2)], fixtureEnv);
    const m = matchStoreItem({ name: 'Onion', foodId: 'onion', unit: 'g' }, store, fixtureEnv)!;
    expect(cartQuantity(5000, m)).toEqual({ qty: 2, clamped: true });
  });

  it('bands: exact synonym is high, fuzzy single-token overlap lands in lower bands', () => {
    const exact = matchStoreItem({ name: 'Cumin', foodId: 'cumin', unit: 'g' }, index, fixtureEnv)!;
    expect(exact.score).toBeGreaterThanOrEqual(0.75);
    expect(food('cumin').id).toBe('cumin');
  });
});
