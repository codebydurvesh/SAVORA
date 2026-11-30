import { describe, expect, it } from 'vitest';
import { findFood } from '@/lib/food';
import { PANTRY_UNITS } from '@/features/pantry/data/constants';
import { canonicalise, co2Of, computeImpact, formatQty, gramsOf, valueOf } from '@/features/pantry/lib/quantity';
import { extractMeta, moveTrailingQuantity, parseChunk, parseQuickAdd, rowFromAi, splitItems } from '@/features/pantry/lib/quickAdd';
import { daysLeftOf } from '@/features/pantry/lib/freshness';

const NOW = new Date('2026-03-10T06:30:00Z'); // Tuesday 12:00 IST
const food = (n: string) => findFood(n)!;

describe('canonicalise (unit contract)', () => {
  it('kg -> g, l -> ml, dozen -> piece x12', () => {
    expect(canonicalise(2, 'kg', food('rice'))).toMatchObject({ quantity: 2000, unit: 'g', unitGrams: 1 });
    expect(canonicalise(1.5, 'l', food('milk'))).toMatchObject({ quantity: 1500, unit: 'ml' });
    expect(canonicalise(1, 'dozen', food('egg'))).toMatchObject({ quantity: 12, unit: 'piece' });
    expect(canonicalise(6, null, food('egg'))).toMatchObject({ quantity: 6, unit: 'piece' });
  });

  it('spoon and cup measures become grams for solids and ml for liquids', () => {
    expect(canonicalise(2, 'tbsp', food('turmeric')).unit).toBe('g');
    expect(canonicalise(1, 'cup', food('milk')).unit).toBe('ml');
  });

  it('packets, jars, cans, loaves become pack; bunches stay bunches', () => {
    expect(canonicalise(2, 'packet', null)).toMatchObject({ quantity: 2, unit: 'pack' });
    expect(canonicalise(1, 'loaf', food('bread')).unit).toBe('pack');
    expect(canonicalise(1, 'bunch', food('spinach'))).toMatchObject({ unit: 'bunch' });
    expect(canonicalise(1, 'bunch', food('spinach')).unitGrams).toBeGreaterThan(0);
  });

  it('missing amount defaults to 1 and is flagged', () => {
    expect(canonicalise(null, null, food('rice'))).toMatchObject({ quantity: 1, defaulted: true });
  });

  it('never outputs a unit outside the contract', () => {
    const units = ['g', 'kg', 'mg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'piece', 'clove', 'slice', 'pinch', 'bunch', 'pack', 'can', 'head', 'handful', 'loaf', 'dozen', 'stick', null];
    for (const u of units) {
      for (const f of [food('rice'), food('milk'), food('garlic'), null]) {
        expect(PANTRY_UNITS).toContain(canonicalise(3, u, f).unit);
      }
    }
  });
});

describe('quantity helpers', () => {
  it('gramsOf, formatQty', () => {
    expect(gramsOf({ quantity: 6, unit: 'piece', unitGrams: 50 })).toBe(300);
    expect(gramsOf({ quantity: 500, unit: 'g' })).toBe(500);
    expect(gramsOf({ quantity: 2, unit: 'pack' })).toBeNull();
    expect(formatQty(1500, 'g')).toBe('1.5 kg');
    expect(formatQty(500, 'ml')).toBe('500 ml');
    expect(formatQty(6, 'piece')).toBe('6 pcs');
    expect(formatQty(1, 'bunch')).toBe('1 bunch');
  });

  it('valueOf prorates the price paid, else uses the catalogue price', () => {
    const item = { quantity: 500, originalQuantity: 500, price: 100, unit: 'g', unitGrams: 1 };
    expect(valueOf(item, null, 250)).toEqual({ valueInr: 50, estimated: false });
    const noPrice = { quantity: 500, unit: 'g', unitGrams: 1 };
    const v = valueOf(noPrice, food('paneer'));
    expect(v.estimated).toBe(true);
    expect(v.valueInr).toBeGreaterThan(0);
  });

  it('impact: rescued only when consumed with 0..3 days left; co2 from the catalogue', () => {
    const base = { quantity: 1000, originalQuantity: 1000, price: 60, unit: 'g', unitGrams: 1, category: 'vegetable' };
    expect(computeImpact(base, food('tomato'), 1000, 'consumed', 2).rescued).toBe(true);
    expect(computeImpact(base, food('tomato'), 1000, 'consumed', 5).rescued).toBe(false);
    expect(computeImpact(base, food('tomato'), 1000, 'wasted', 1).rescued).toBe(false);
    expect(computeImpact(base, food('tomato'), 1000, 'consumed', -1).rescued).toBe(false);
    const i = computeImpact(base, food('tomato'), 500, 'wasted', -1);
    expect(i.grams).toBe(500);
    expect(i.valueInr).toBe(30);
    expect(i.co2Kg).toBeCloseTo((food('tomato').co2KgPerKg * 500) / 1000, 2);
    expect(co2Of(1000, null, 'meat')).toBeGreaterThan(co2Of(1000, null, 'vegetable'));
  });
});

describe('splitItems', () => {
  it('splits on commas, newlines and "and" only before a quantity cue', () => {
    expect(splitItems('2 kg rice, 6 eggs, a bunch of spinach, 500ml milk')).toHaveLength(4);
    expect(splitItems('salt and pepper')).toEqual(['salt and pepper']);
    expect(splitItems('mac and cheese')).toEqual(['mac and cheese']);
    expect(splitItems('2 eggs and 3 tomatoes')).toEqual(['2 eggs', '3 tomatoes']);
    expect(splitItems('milk\nbread\n- eggs')).toHaveLength(3);
  });

  it('does not break thousands separators and caps at 40 chunks', () => {
    expect(splitItems('1,000 g rice')).toEqual(['1,000 g rice']);
    expect(splitItems(Array.from({ length: 60 }, (_, i) => `item${i}`).join(', '))).toHaveLength(40);
  });
});

describe('extractMeta', () => {
  it('pulls out opened, frozen, leftover, location, price and expiry hints', () => {
    expect(extractMeta('opened milk 500ml', NOW)).toMatchObject({ opened: true });
    expect(extractMeta('frozen peas 500g', NOW)).toMatchObject({ frozen: true, location: 'freezer' });
    expect(extractMeta('leftover dal', NOW)).toMatchObject({ cooked: true });
    expect(extractMeta('paneer in the fridge', NOW)).toMatchObject({ location: 'fridge' });
    expect(extractMeta('spinach for Rs 40', NOW).price).toBe(40);
    expect(extractMeta('milk ₹55', NOW).price).toBe(55);
    const e = extractMeta('curd 400g expires in 3 days', NOW);
    expect(daysLeftOf(e.expiry!, NOW)).toBe(3);
    expect(daysLeftOf(extractMeta('bread expires tomorrow', NOW).expiry!, NOW)).toBe(1);
    expect(daysLeftOf(extractMeta('bread best before today', NOW).expiry!, NOW)).toBe(0);
  });

  it('weekday and date hints resolve to the next occurrence', () => {
    const fri = extractMeta('yogurt use by friday', NOW).expiry!; // NOW is Tuesday 10 March
    expect(daysLeftOf(fri, NOW)).toBe(3);
    const d = extractMeta('cheese expires 20 mar', NOW).expiry!;
    expect(daysLeftOf(d, NOW)).toBe(10);
    const wrapped = extractMeta('cheese expires 1 jan', NOW).expiry!;
    expect(daysLeftOf(wrapped, NOW)).toBeGreaterThan(200);
  });
});

describe('parseQuickAdd', () => {
  it('parses the headline example into four correct rows', () => {
    const { rows, unparsed } = parseQuickAdd('2 kg rice, 6 eggs, a bunch of spinach, 500ml milk', NOW);
    expect(unparsed).toEqual([]);
    expect(rows).toHaveLength(4);
    const [rice, eggs, spinach, milk] = rows;
    expect(rice).toMatchObject({ foodId: 'rice', quantity: 2000, unit: 'g', confidence: 'high' });
    expect(eggs).toMatchObject({ foodId: 'egg', quantity: 6, unit: 'piece' });
    expect(spinach).toMatchObject({ foodId: 'spinach', quantity: 1, unit: 'bunch', location: 'fridge' });
    expect(milk).toMatchObject({ foodId: 'milk', quantity: 500, unit: 'ml', location: 'fridge' });
    for (const r of rows) {
      expect(r.expirySource).toBe('predicted');
      expect(r.expiresAt.endsWith('T18:29:59.999Z')).toBe(true);
      expect(new Date(r.expiresAt).getTime()).toBeGreaterThan(NOW.getTime());
    }
    expect(new Date(rice.expiresAt).getTime()).toBeGreaterThan(new Date(spinach.expiresAt).getTime());
  });

  it('applies hints: opened shortens, frozen goes to the freezer, explicit expiry is manual', () => {
    const [closed] = parseQuickAdd('500 ml milk', NOW).rows;
    const [opened] = parseQuickAdd('500 ml milk opened', NOW).rows;
    expect(opened.opened).toBe(true);
    expect(new Date(opened.expiresAt).getTime()).toBeLessThanOrEqual(new Date(closed.expiresAt).getTime());
    const [peas] = parseQuickAdd('frozen peas 500g', NOW).rows;
    expect(peas.location).toBe('freezer');
    const [manual] = parseQuickAdd('curd 400g expires in 2 days', NOW).rows;
    expect(manual.expirySource).toBe('manual');
    expect(daysLeftOf(new Date(manual.expiresAt), NOW)).toBe(2);
  });

  it('flags unknown foods with low confidence and asks for the AI', () => {
    const res = parseQuickAdd('2 packets xyzzyfood, 1 kg rice', NOW);
    const bad = res.rows.find((r) => r.confidence === 'low');
    expect(bad).toBeDefined();
    expect(bad!.warnings.length).toBeGreaterThan(0);
    expect(res.needsAi).toBe(true);
    expect(parseQuickAdd('2 kg rice, 6 eggs', NOW).needsAi).toBe(false);
  });

  it('defaults a missing amount to 1 (medium confidence) and handles word numbers', () => {
    const [r] = parseQuickAdd('rice', NOW).rows;
    expect(r).toMatchObject({ quantity: 1, confidence: 'medium' });
    expect(parseQuickAdd('half a dozen eggs', NOW).rows[0]).toMatchObject({ quantity: 6, unit: 'piece' });
    expect(parseQuickAdd('a dozen bananas', NOW).rows[0]).toMatchObject({ quantity: 12, unit: 'piece' });
    expect(parseQuickAdd('two onions', NOW).rows[0].quantity).toBe(2);
  });

  it('survives garbage: no rows, no throw', () => {
    expect(parseQuickAdd('', NOW).rows).toEqual([]);
    expect(parseQuickAdd('!!! ??? 123', NOW).rows).toEqual([]);
    expect(() => parseQuickAdd('\u0000\u0001 , , ;; \n\n', NOW)).not.toThrow();
  });

  it('keeps leftovers short-lived', () => {
    const row = parseChunk('leftover dal', NOW, 0)!;
    expect(row.cooked).toBe(true);
    expect(row.location).toBe('fridge');
    expect(daysLeftOf(new Date(row.expiresAt), NOW)).toBeLessThanOrEqual(3);
  });
});

describe('parseQuickAdd: trailing quantities (QA: "masoor dal 2 kg" became 1 pack)', () => {
  it('reads "<name> <qty> <unit>" the same as "<qty> <unit> <name>"', () => {
    const [dal] = parseQuickAdd('masoor dal 2 kg', NOW).rows;
    expect(dal).toMatchObject({ foodId: 'lentils', quantity: 2000, unit: 'g', confidence: 'high' });
    const [milk] = parseQuickAdd('Amul milk 500ml', NOW).rows;
    expect(milk).toMatchObject({ foodId: 'milk', quantity: 500, unit: 'ml' });
    const [rice] = parseQuickAdd('rice - 5kg', NOW).rows;
    expect(rice).toMatchObject({ foodId: 'rice', quantity: 5000, unit: 'g', name: 'Rice' });
  });

  it('handles fractions, decimals, count words, packs and a separator, in a multi-item list', () => {
    const { rows, unparsed } = parseQuickAdd('tomato 1/2 kg, paneer 200g, atta: 1.5 kg, salt 1 pack, eggs x 6, oil 1 l', NOW);
    expect(unparsed).toEqual([]);
    expect(rows.map((r) => [r.foodId, r.quantity, r.unit])).toEqual([
      ['tomato', 500, 'g'],
      ['paneer', 200, 'g'],
      ['atta', 1500, 'g'],
      ['salt', 1, 'pack'],
      ['egg', 6, 'piece'],
      ['vegetable_oil', 1000, 'ml'],
    ]);
  });

  it('keeps the original text and does not touch leading-quantity or number-in-name lines', () => {
    expect(parseQuickAdd('masoor dal 2 kg', NOW).rows[0].raw).toBe('masoor dal 2 kg');
    expect(moveTrailingQuantity('2 kg rice')).toBe('2 kg rice');
    expect(moveTrailingQuantity('a bunch of spinach')).toBe('a bunch of spinach');
    expect(moveTrailingQuantity('Max 6')).toBe('Max 6'); // "x 6" needs whitespace before the x
    expect(moveTrailingQuantity('Omega 3 capsules')).toBe('Omega 3 capsules');
    expect(moveTrailingQuantity('masoor dal 2 kg')).toBe('2 kg masoor dal');
    expect(parseQuickAdd('2 kg rice, 6 eggs, a bunch of spinach, 500ml milk', NOW).rows.map((r) => r.quantity)).toEqual([2000, 6, 1, 500]);
  });
});

describe('rowFromAi', () => {
  it('runs AI items through the same resolver (food lookup, canonical units, predicted expiry)', () => {
    const row = rowFromAi({ name: 'Tomatoes', quantity: 2, unit: 'kg', location: 'fridge' }, NOW, 7);
    expect(row).toMatchObject({ via: 'ai', foodId: 'tomato', quantity: 2000, unit: 'g', location: 'fridge', expirySource: 'predicted' });
    const hinted = rowFromAi({ name: 'Mystery Sauce', quantity: 1, daysUntilExpiry: 5 }, NOW, 8);
    expect(hinted.expirySource).toBe('manual');
  });

  it('strips control characters and angle brackets from AI names', () => {
    const row = rowFromAi({ name: '<b>Evil\u0007 Rice</b>', quantity: 1 }, NOW, 1);
    expect(row.name).not.toMatch(/[<>\u0007]/);
  });
});
