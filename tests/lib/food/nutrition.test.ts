import { describe, expect, it } from 'vitest';
import {
  DAILY_VALUES,
  ZERO_NUTRIENTS,
  addNutrients,
  computeNutrition,
  computeNutritionBreakdown,
  estimateCost,
  macroCalorieShare,
  parseIngredientLine,
  parseRecipeIngredient,
  percentDailyValue,
  roundNutrients,
  scaleNutrients,
  sumNutrients,
} from '@/lib/food';

const lines = (...l: string[]) => l.map(parseIngredientLine);

describe('nutrient arithmetic', () => {
  it('ZERO_NUTRIENTS is all zeros and immutable', () => {
    expect(Object.values(ZERO_NUTRIENTS).every((v) => v === 0)).toBe(true);
    expect(Object.isFrozen(ZERO_NUTRIENTS)).toBe(true);
  });

  it('addNutrients / scaleNutrients return new objects and never mutate', () => {
    const a = { ...ZERO_NUTRIENTS, calories: 100, protein: 5 };
    const b = { ...ZERO_NUTRIENTS, calories: 50, protein: 2.5, sodium: 10 };
    const sum = addNutrients(a, b);
    expect(sum).toMatchObject({ calories: 150, protein: 7.5, sodium: 10 });
    expect(a.calories).toBe(100);
    const half = scaleNutrients(sum, 0.5);
    expect(half.calories).toBe(75);
    expect(sum.calories).toBe(150);
    expect(scaleNutrients(sum, NaN).calories).toBe(0);
    expect(addNutrients(ZERO_NUTRIENTS, ZERO_NUTRIENTS)).not.toBe(ZERO_NUTRIENTS);
  });

  it('sums, rounds, and reports percent daily value', () => {
    const n = { ...ZERO_NUTRIENTS, calories: 1000.04, protein: 25 };
    expect(sumNutrients([n, n]).calories).toBeCloseTo(2000.08, 2);
    expect(roundNutrients(n, 0).calories).toBe(1000);
    expect(percentDailyValue(n).calories).toBeCloseTo(50, 1);
    expect(percentDailyValue(n).protein).toBe(50);
    expect(DAILY_VALUES.calories).toBe(2000);
  });

  it('computes the calorie share of macros', () => {
    const s = macroCalorieShare({ ...ZERO_NUTRIENTS, protein: 25, carbs: 25, fat: 11.11 });
    expect(s.protein + s.carbs + s.fat).toBeCloseTo(1, 5);
    expect(macroCalorieShare(ZERO_NUTRIENTS)).toEqual({ protein: 0, carbs: 0, fat: 0 });
  });
});

describe('computeNutrition', () => {
  it('multiplies per-100g values by grams', () => {
    const r = computeNutrition(lines('200 g chicken breast'));
    expect(r.total.calories).toBeCloseTo(240, 1); // 120 kcal/100 g
    expect(r.total.protein).toBeCloseTo(45, 1);
    expect(r.unknown).toEqual([]);
    expect(r.coverage).toBe(1);
  });

  it('adds several ingredients (cup / tbsp / piece conversions included)', () => {
    const r = computeNutrition(lines('1 cup all-purpose flour', '2 eggs', '1 tbsp olive oil'));
    // flour 125 g * 3.64 + eggs 88 g * 1.43 + oil 13.5 g * 8.84
    expect(r.total.calories).toBeCloseTo(455 + 125.84 + 119.34, 0);
    expect(r.total.fat).toBeGreaterThan(20);
    expect(r.coverage).toBe(1);
  });

  it('reports unknown ingredients and lowers coverage (0-1 fraction)', () => {
    const r = computeNutrition(lines('100 g paneer', '200 g tempeh'));
    expect(r.unknown).toEqual(['tempeh']);
    expect(r.coverage).toBe(0.5);
    expect(r.total.calories).toBeCloseTo(285, 1);
  });

  it('counts lines with no way to get grams as unknown', () => {
    const r = computeNutrition([parseRecipeIngredient('Rice', '2 pieces')]);
    expect(r.unknown).toEqual(['Rice']);
    expect(r.coverage).toBe(0);
  });

  it('ignores "to taste" / garnish lines for coverage', () => {
    const r = computeNutrition([parseRecipeIngredient('Chicken breast', '200g'), parseRecipeIngredient('Salt', 'to taste'), parseRecipeIngredient('Fresh berries', 'for topping')]);
    expect(r.coverage).toBe(1);
    expect(r.unknown).toEqual([]);
  });

  it('handles empty / garbage input without throwing', () => {
    expect(computeNutrition([])).toEqual({ total: ZERO_NUTRIENTS, unknown: [], coverage: 0 });
    expect(() => computeNutrition(null as never)).not.toThrow();
    expect(() => computeNutrition([null as never, undefined as never])).not.toThrow();
  });

  it('provides a per-ingredient breakdown', () => {
    const rows = computeNutritionBreakdown([...lines('100 g paneer', '200 g tempeh'), parseRecipeIngredient('Salt', 'to taste')]);
    expect(rows.map((r) => r.status)).toEqual(['computed', 'unknown', 'negligible']);
    expect(rows[0].nutrients?.protein).toBeCloseTo(18.5, 1);
  });
});

describe('estimateCost', () => {
  it('prices known foods by weight (INR per 100 g)', () => {
    const c = estimateCost(lines('200 g paneer', '1 kg onion'));
    expect(c.currency).toBe('INR');
    expect(c.perItem[0]).toMatchObject({ name: 'paneer', cost: 80, estimated: false }); // 40 per 100 g
    expect(c.perItem[1]).toMatchObject({ name: 'onion', cost: 35, estimated: false }); // 3.5 per 100 g
    expect(c.total).toBe(115);
  });

  it('marks guesses as estimated: unknown foods, missing weights, sprinkles', () => {
    const c = estimateCost([
      parseIngredientLine('200 g tempeh'), // unknown food, known weight -> generic price
      parseRecipeIngredient('Rice', '2 pieces'), // known food, no weight -> 30 g portion
      parseRecipeIngredient('Salt', 'to taste'), // 3 g sprinkle
    ]);
    expect(c.perItem.every((i) => i.estimated)).toBe(true);
    expect(c.perItem[0].cost).toBe(16); // 8 per 100 g generic
    expect(c.perItem[1].cost).toBeCloseTo(3.6, 2);
    expect(c.perItem[2].cost).toBeLessThan(0.5);
  });

  it('costs water at zero and survives garbage', () => {
    expect(estimateCost(lines('1 cup water')).total).toBe(0);
    expect(estimateCost([]).total).toBe(0);
    expect(() => estimateCost(null as never)).not.toThrow();
  });
});
