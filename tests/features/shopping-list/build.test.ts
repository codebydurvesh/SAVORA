import { describe, expect, it } from 'vitest';
import { applyRequirements, buildItems, finalizeItem, itemToRequirement, manualRequirement, repriceItem } from '@/features/shopping-list/lib/build';
import { buildPantryStock } from '@/features/shopping-list/lib/pantry';
import { buildStoreIndex } from '@/features/shopping-list/lib/storeMatch';
import { computeTotals } from '@/features/shopping-list/lib/pricing';
import type { StoredItem } from '@/features/shopping-list/lib/types';
import { defaultEnv } from '@/features/shopping-list/lib/defaultEnv';
import { fixtureEnv, req } from './fixtures';

const NOW = new Date('2026-12-01T10:00:00Z');
const stockOf = (rows: Parameters<typeof buildPantryStock>[0]) => buildPantryStock(rows, fixtureEnv, NOW);
const pantryRow = (over: Record<string, unknown>) => ({ _id: 'p1', expiresAt: new Date(NOW.getTime() + 5 * 86_400_000), status: 'active', ...over }) as Parameters<typeof buildPantryStock>[0][number];

describe('buildItems', () => {
  it('subtracts the pantry, plans packs, prices and groups into aisles', () => {
    const { items, warnings } = buildItems(
      [req({ key: 'rice', unit: 'g', gross: 1200 }), req({ key: 'milk', unit: 'ml', gross: 700 }), req({ key: 'onion', unit: 'g', gross: 400 })],
      { env: fixtureEnv, pantry: stockOf([pantryRow({ name: 'Rice', foodId: 'rice', quantity: 200, unit: 'g' })]) }
    );
    expect(warnings).toEqual([]);
    const rice = items.find((i) => i.key === 'rice')!;
    expect(rice.pantryQty).toBe(200);
    expect(rice.quantity + rice.pantryQty).toBe(rice.grossQty);
    expect(rice.pack!.bought).toBeGreaterThanOrEqual(rice.quantity);
    expect(rice.aisle).toBe('Grains & Pulses');
    expect(rice.priceSource).toBe('estimate');
    expect(items.find((i) => i.key === 'milk')!.pack!.label).toBe('1 × 1 L');
    expect(items.find((i) => i.key === 'onion')!.pack!.loose).toBe(true);
  });

  it('marks an item fully covered by the pantry as inPantry with zero cost', () => {
    const { items } = buildItems([req({ key: 'rice', unit: 'g', gross: 500 })], { env: fixtureEnv, pantry: stockOf([pantryRow({ name: 'Rice', foodId: 'rice', quantity: 1, unit: 'kg' })]) });
    expect(items[0]).toMatchObject({ inPantry: true, estimatedCost: 0, quantity: 500, pantryQty: 500 });
    expect(items[0].pantryValue).toBeGreaterThan(0);
    expect(computeTotals(items)).toMatchObject({ estimatedCost: 0, itemCount: 0 });
  });

  it('keeps "to taste" staples out of cost and flags owned ones', () => {
    const salt = req({ key: 'salt', unit: 'g', gross: 0, unquantified: true });
    const none = buildItems([salt], { env: fixtureEnv }).items[0];
    expect(none).toMatchObject({ unquantified: true, inPantry: false, estimatedCost: 0, quantity: 0 });
    const owned = buildItems([salt], { env: fixtureEnv, pantry: stockOf([pantryRow({ name: 'Salt', foodId: 'salt', quantity: 1, unit: 'pack' })]) }).items[0];
    expect(owned.inPantry).toBe(true);
  });

  it('prefers a store price (and pack) when a confident match exists', () => {
    const store = buildStoreIndex([{ _id: 's1', name: 'Onions', unit: 'kg', pricePerUnit: 30, category: 'Vegetables', stock: 50 }], fixtureEnv);
    const item = buildItems([req({ key: 'onion', unit: 'g', gross: 730 })], { env: fixtureEnv, store }).items[0];
    expect(item.priceSource).toBe('store');
    expect(item.storeIngredient).toBe('s1');
    expect(item.storeMatch?.confidence).toBe('high');
    expect(item.estimatedCost).toBeCloseTo(24, 5);
  });

  it('flags unknown foods as unpriced instead of inventing a price', () => {
    const item = buildItems([req({ key: 'taco-shell|piece', unit: 'piece', gross: 8, foodId: undefined, name: 'Taco Shell' })], { env: fixtureEnv }).items[0];
    expect(item.priceSource).toBe('none');
    expect(item.estimatedCost).toBe(0);
    expect(computeTotals([item]).unpricedCount).toBe(1);
  });
});

const stored = (over: Partial<StoredItem>): StoredItem => ({ ...finalizeItem(req({ key: 'rice', unit: 'g', gross: 500 }), { covered: 0, uses: [], present: false }, { env: fixtureEnv }), _id: 'item1', ...over });

describe('applyRequirements (merge into an existing list)', () => {
  it('merges quantities by key, keeping _id and notes', () => {
    const prev = [stored({ notes: 'brand X' })];
    const res = applyRequirements(prev, [req({ key: 'rice', unit: 'g', gross: 100 })], { env: fixtureEnv });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]._id).toBe('item1');
    expect(res.items[0].notes).toBe('brand X');
    expect(res.items[0].grossQty).toBe(600);
    expect(res.touched).toEqual(['rice']);
  });

  it('un-checks a ticked item whose need grew beyond what was bought, and says so', () => {
    const prev = [stored({ checked: true })]; // needs 500 g -> 1 x 500 g pack (bought 500)
    const res = applyRequirements(prev, [req({ key: 'rice', unit: 'g', gross: 900 })], { env: fixtureEnv });
    expect(res.items[0].checked).toBe(false);
    expect(res.items[0].notes).toContain('+ more needed');
  });

  it('keeps a ticked item ticked when the bought pack still covers the new need', () => {
    const prev = [stored({ checked: true, key: 'rice' })];
    const res = applyRequirements([{ ...prev[0], pack: { ...prev[0].pack!, bought: 1000 } }], [req({ key: 'rice', unit: 'g', gross: 100 })], { env: fixtureEnv });
    expect(res.items[0].checked).toBe(true);
  });

  it('appends new keys and leaves other items byte-identical', () => {
    const prev = [stored({})];
    const res = applyRequirements(prev, [req({ key: 'onion', unit: 'g', gross: 300 })], { env: fixtureEnv }, 'user');
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toEqual(prev[0]);
    expect(res.items[1].addedBy).toBe('user');
  });

  it('round trips: item -> requirement -> item is stable', () => {
    const item = stored({});
    const r = itemToRequirement(item);
    expect(r.gross).toBe(item.grossQty);
    expect(r.key).toBe('rice');
  });
});

describe('repriceItem (user edits the quantity)', () => {
  it('re-packs and re-prices keeping the pantry share', () => {
    const item = stored({});
    const edited = repriceItem(item, 2300, { env: fixtureEnv });
    expect(edited.quantity).toBe(2300);
    expect(edited.pack!.bought).toBeGreaterThanOrEqual(2300);
    expect(edited.estimatedCost).toBeGreaterThan(item.estimatedCost);
    expect(edited._id).toBe('item1');
  });
});

describe('manualRequirement (typed items, real food library)', () => {
  it('parses "2 kg onions" into grams and merges with the same food by key', () => {
    const r = manualRequirement('2 kg onions', defaultEnv)!;
    expect(r.key).toBe('onion');
    expect(r.unit).toBe('g');
    expect(r.gross).toBe(2000);
    expect(r.estimated).toBe(false);
  });

  it('assumes the smallest pack when no quantity is given', () => {
    const milk = manualRequirement('milk', defaultEnv)!;
    expect(milk.unit).toBe('ml');
    expect(milk.gross).toBeGreaterThan(0);
    expect(milk.estimated).toBe(true);
    const unknown = manualRequirement('tissue paper', defaultEnv)!;
    expect(unknown.foodId).toBeUndefined();
    expect(unknown.name).toBe('Tissue Paper');
  });

  it('returns null for empty text', () => {
    expect(manualRequirement('   ', defaultEnv)).toBeNull();
  });
});
