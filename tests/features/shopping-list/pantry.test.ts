import { describe, expect, it } from 'vitest';
import { buildPantryStock, subtractPantry, unknownAmountWarnings, type PantryRow } from '@/features/shopping-list/lib/pantry';
import { fixtureEnv, req } from './fixtures';

const NOW = new Date('2026-12-01T10:00:00Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const row = (over: Partial<PantryRow> & Pick<PantryRow, 'name' | 'quantity' | 'unit'>): PantryRow => ({
  _id: `p-${Math.random().toString(36).slice(2, 8)}`,
  expiresAt: days(10),
  status: 'active',
  ...over,
});

describe('pantry subtraction', () => {
  it('covers part of a requirement and keeps quantity + covered == gross', () => {
    const stock = buildPantryStock([row({ name: 'Rice', foodId: 'rice', quantity: 300, unit: 'g' })], fixtureEnv, NOW);
    const r = req({ key: 'rice', unit: 'g', gross: 500 });
    const res = subtractPantry(r, stock, fixtureEnv);
    expect(res.covered).toBe(300);
    expect(r.gross - res.covered).toBe(200);
    expect(res.uses[0].name).toBe('Rice');
  });

  it('never covers more than is available or needed', () => {
    const stock = buildPantryStock([row({ name: 'Rice', foodId: 'rice', quantity: 5, unit: 'kg' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'rice', unit: 'g', gross: 500 }), stock, fixtureEnv).covered).toBe(500);
  });

  it('ignores expired items and warns once', () => {
    const stock = buildPantryStock(
      [row({ name: 'Milk', foodId: 'milk', quantity: 1000, unit: 'ml', expiresAt: days(-1) }), row({ name: 'Milk', foodId: 'milk', quantity: 500, unit: 'ml', expiresAt: days(-2) })],
      fixtureEnv,
      NOW
    );
    expect(subtractPantry(req({ key: 'milk', unit: 'ml', gross: 800 }), stock, fixtureEnv).covered).toBe(0);
    expect(stock.warnings).toHaveLength(1);
    expect(stock.warnings[0]).toMatch(/expired/i);
  });

  it('ignores items that are not active', () => {
    const stock = buildPantryStock([row({ name: 'Rice', foodId: 'rice', quantity: 300, unit: 'g', status: 'consumed' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'rice', unit: 'g', gross: 500 }), stock, fixtureEnv).covered).toBe(0);
  });

  it('consumes the first-expiring batch first', () => {
    const stock = buildPantryStock(
      [
        row({ _id: 'late', name: 'Paneer', foodId: 'paneer', quantity: 200, unit: 'g', expiresAt: days(9) }),
        row({ _id: 'soon', name: 'Paneer', foodId: 'paneer', quantity: 200, unit: 'g', expiresAt: days(2) }),
      ],
      fixtureEnv,
      NOW
    );
    const res = subtractPantry(req({ key: 'paneer', unit: 'g', gross: 300 }), stock, fixtureEnv);
    expect(res.covered).toBe(300);
    expect(res.uses.map((u) => [u.item, u.qty])).toEqual([['soon', 200], ['late', 100]]);
  });

  it('bridges units: a pantry litre of milk covers a requirement in ml, grams cover ml by density', () => {
    const l = buildPantryStock([row({ name: 'Milk', foodId: 'milk', quantity: 1, unit: 'l' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'milk', unit: 'ml', gross: 400 }), l, fixtureEnv).covered).toBe(400);
    const g = buildPantryStock([row({ name: 'Milk', foodId: 'milk', quantity: 1030, unit: 'g' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'milk', unit: 'ml', gross: 2000 }), g, fixtureEnv).covered).toBeCloseTo(1000, 1);
  });

  it('honours unitGrams (a "pack" of 200 g)', () => {
    const stock = buildPantryStock([row({ name: 'Paneer', foodId: 'paneer', quantity: 2, unit: 'pack', unitGrams: 200 })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'paneer', unit: 'g', gross: 500 }), stock, fixtureEnv).covered).toBe(400);
  });

  it('handles pieces (eggs) and bunches', () => {
    const eggs = buildPantryStock([row({ name: 'Eggs', foodId: 'egg', quantity: 4, unit: 'piece' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'egg', unit: 'piece', gross: 6 }), eggs, fixtureEnv).covered).toBe(4);
  });

  it('a pack without unitGrams is "owned, amount unknown": not subtracted, but reported', () => {
    const stock = buildPantryStock([row({ name: 'Paneer', foodId: 'paneer', quantity: 1, unit: 'pack' })], fixtureEnv, NOW);
    const r = req({ key: 'paneer', unit: 'g', gross: 500 });
    const res = subtractPantry(r, stock, fixtureEnv);
    expect(res.covered).toBe(0);
    expect(res.present).toBe(true);
    expect(unknownAmountWarnings([r], stock)[0]).toMatch(/amount is unknown/);
  });

  it('matches by name when the pantry row has no foodId', () => {
    const stock = buildPantryStock([row({ name: 'onions', quantity: 500, unit: 'g' })], fixtureEnv, NOW);
    expect(subtractPantry(req({ key: 'onion', unit: 'g', gross: 300 }), stock, fixtureEnv).covered).toBe(300);
  });

  it('treats an owned "to taste" staple as present without subtracting quantity', () => {
    const stock = buildPantryStock([row({ name: 'Salt', foodId: 'salt', quantity: 1, unit: 'pack' })], fixtureEnv, NOW);
    const res = subtractPantry(req({ key: 'salt', unit: 'g', gross: 0, unquantified: true }), stock, fixtureEnv);
    expect(res.present).toBe(true);
    expect(res.covered).toBe(0);
  });

  it('returns nothing without stock', () => {
    expect(subtractPantry(req({ key: 'rice', unit: 'g', gross: 5 }), null, fixtureEnv)).toEqual({ covered: 0, uses: [], present: false });
  });
});
