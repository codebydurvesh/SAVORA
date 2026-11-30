import { describe, expect, it } from 'vitest';
import { CANONICAL_UNITS, convertQuantity, formatGrams, getFoodById, normalizeUnit, toGrams, toMl, unitKind } from '@/lib/food';

const food = (id: string) => getFoodById(id)!;

describe('normalizeUnit', () => {
  it.each([
    ['g', 'g'], ['gm', 'g'], ['grams', 'g'], ['Kg', 'kg'], ['kilos', 'kg'], ['mg', 'mg'],
    ['oz', 'oz'], ['ounces', 'oz'], ['lbs', 'lb'], ['pound', 'lb'],
    ['ml', 'ml'], ['millilitres', 'ml'], ['L', 'l'], ['ltrs', 'l'], ['litre', 'l'],
    ['tsp', 'tsp'], ['teaspoons', 'tsp'], ['Tbsp.', 'tbsp'], ['tablespoon', 'tbsp'], ['cups', 'cup'],
    ['fl oz', 'fl_oz'], ['fl. oz', 'fl_oz'], ['pcs', 'piece'], ['nos', 'piece'], ['whole', 'piece'],
    ['cloves', 'clove'], ['slices', 'slice'], ['pinches', 'pinch'], ['bunches', 'bunch'], ['tins', 'can'],
    ['packets', 'pack'], ['sticks', 'stick'], ['loaves', 'loaf'], ['dozen', 'dozen'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeUnit(input)).toBe(expected);
  });

  it('returns null for unknown units and non-strings', () => {
    expect(normalizeUnit('parsecs')).toBeNull();
    expect(normalizeUnit('')).toBeNull();
    expect(normalizeUnit(undefined as unknown as string)).toBeNull();
  });

  it('only ever returns members of CANONICAL_UNITS', () => {
    for (const u of ['gms', 'Tbsp', 'ltr', 'pcs', 'tins', 'doz']) {
      expect(CANONICAL_UNITS as readonly string[]).toContain(normalizeUnit(u));
    }
    expect(unitKind('kg')).toBe('weight');
    expect(unitKind('cup')).toBe('volume');
    expect(unitKind('clove')).toBe('count');
    expect(unitKind('nonsense')).toBeNull();
  });
});

describe('toGrams', () => {
  it('converts weight units exactly', () => {
    expect(toGrams(200, 'g')).toBe(200);
    expect(toGrams(1.5, 'kg')).toBe(1500);
    expect(toGrams(500, 'mg')).toBe(0.5);
    expect(toGrams(8, 'oz')).toBeCloseTo(226.8, 1);
    expect(toGrams(1, 'lb')).toBeCloseTo(453.59, 1);
  });

  it('uses the food-specific cup weight rather than water density', () => {
    expect(toGrams(1, 'cup', food('maida'))).toBe(125); // flour
    expect(toGrams(1, 'cup', food('milk'))).toBe(245);
    expect(toGrams(1, 'cup')).toBe(240); // unknown food -> water
  });

  it('derives tsp/tbsp/cup from whichever is known (cup = 16 tbsp = 48 tsp)', () => {
    // sugar: tsp 4.2, tbsp 12.5, cup 200 -> direct values win
    expect(toGrams(3, 'tbsp', food('sugar'))).toBe(37.5);
    // baking soda only has tsp: tbsp is derived = 3 tsp
    expect(toGrams(1, 'tbsp', food('baking_soda'))).toBeCloseTo(13.8, 1);
  });

  it('uses density for ml / l and defaults to 1 g/ml', () => {
    expect(toGrams(100, 'ml', food('milk'))).toBeCloseTo(103, 0);
    expect(toGrams(1, 'l', food('olive_oil'))).toBeCloseTo(910, 0);
    expect(toGrams(250, 'ml')).toBe(250);
  });

  it('handles count units with per-food weights and global defaults', () => {
    expect(toGrams(2, null, food('egg'))).toBe(88); // null unit == pieces
    expect(toGrams(4, 'clove', food('garlic'))).toBe(12);
    expect(toGrams(2, 'slice', food('bread'))).toBe(56);
    expect(toGrams(1, 'pinch')).toBe(0.3);
    expect(toGrams(1, 'can', food('tomato_puree'))).toBe(400);
    expect(toGrams(1, 'can', food('chickpeas_cooked'))).toBe(240); // drained legumes
    expect(toGrams(1, 'stick', food('butter'))).toBe(113);
    expect(toGrams(1, 'dozen', food('egg'))).toBe(528);
  });

  it('returns null when it cannot know (no piece weight, unknown unit, bad input)', () => {
    expect(toGrams(2, 'piece', food('rice'))).toBeNull();
    expect(toGrams(1, 'parsec', food('rice'))).toBeNull();
    expect(toGrams(-1, 'g')).toBeNull();
    expect(toGrams(NaN, 'g')).toBeNull();
    expect(toGrams(2, null)).toBeNull();
  });

  it('exposes toMl and convertQuantity', () => {
    expect(toMl(2, 'tbsp')).toBe(30);
    expect(toMl(1, 'cup')).toBe(240);
    expect(toMl(1, 'g')).toBeNull();
    expect(convertQuantity(1, 'cup', 'g', food('maida'))).toBe(125);
    expect(convertQuantity(250, 'g', 'cup', food('maida'))).toBe(2);
    expect(convertQuantity(1, 'kg', 'g')).toBe(1000);
    expect(convertQuantity(1, 'nonsense', 'g')).toBeNull();
  });

  it('formats grams for shopping lists', () => {
    expect(formatGrams(80)).toEqual({ amount: 80, unit: 'g' });
    expect(formatGrams(1250)).toEqual({ amount: 1.25, unit: 'kg' });
  });
});
