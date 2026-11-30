import { describe, expect, it } from 'vitest';
import {
  computeNutrition,
  computeNutritionBreakdown,
  computeNutritionDetailed,
  estimatePortionGrams,
  findFood,
  parseIngredientLine,
  parseRecipeIngredient,
  ZERO_NUTRIENTS,
} from '@/lib/food';

const lines = (...l: string[]) => l.map(parseIngredientLine);

describe('src/lib/food/nutrition.ts keeps its contract', () => {
  it('computeNutrition: shape, strict classification and 0-1 coverage', () => {
    const r = computeNutrition(lines('100 g paneer', '200 g zzzunknown'));
    expect(Object.keys(r).sort()).toEqual(['coverage', 'total', 'unknown']);
    expect(r.unknown).toEqual(['zzzunknown']);
    expect(r.coverage).toBe(0.5);
    expect(computeNutrition([])).toEqual({ total: ZERO_NUTRIENTS, unknown: [], coverage: 0 });
    expect(() => computeNutrition(null as never)).not.toThrow();
  });

  it('computeNutritionBreakdown keeps computed / unknown / negligible', () => {
    const rows = computeNutritionBreakdown([...lines('100 g paneer', '200 g zzzunknown'), parseRecipeIngredient('Salt', 'to taste')]);
    expect(rows.map((r) => r.status)).toEqual(['computed', 'unknown', 'negligible']);
  });
});

describe('computeNutritionDetailed', () => {
  it('with estimateMissing:false it classifies exactly like computeNutrition', () => {
    const ings = [...lines('100 g paneer', '200 g zzzunknown', '2 pieces rice'), parseRecipeIngredient('Salt', 'to taste')];
    const strict = computeNutrition(ings);
    const d = computeNutritionDetailed(ings, { estimateMissing: false });
    expect(d.total).toEqual(strict.total);
    expect(d.unknown).toEqual(strict.unknown);
    expect(d.coverage).toBe(strict.coverage);
    expect(d.estimatedCount).toBe(0);
  });

  it('estimates lines the strict version cannot weigh and keeps `unknown` aligned', () => {
    const ings = [parseRecipeIngredient('Rice', '2 pieces'), parseRecipeIngredient('Salt', 'to taste'), ...lines('100 g paneer')];
    const d = computeNutritionDetailed(ings);
    expect(d.items.map((i) => i.status)).toEqual(['estimated', 'estimated', 'computed']);
    expect(d.estimatedCount).toBe(2);
    expect(d.total.calories).toBeGreaterThan(computeNutrition(ings).total.calories);
    // count-based coverage is unchanged by estimation (still the strict definition) ...
    expect(d.coverage).toBe(computeNutrition(ings).coverage);
    // ... while the weighted coverage reflects the estimate at half confidence
    expect(d.weightedCoverage).toBeGreaterThan(0.5);
    expect(d.weightedCoverage).toBeLessThan(1);
  });

  it('"to taste" defaults: salt 1.5 g, oil 5 g, other seasonings tiny', () => {
    expect(estimatePortionGrams(findFood('salt')!, { toTaste: true })).toBe(1.5);
    expect(estimatePortionGrams(findFood('olive oil')!, { toTaste: true })).toBe(5);
    expect(estimatePortionGrams(findFood('turmeric')!, { toTaste: true })).toBeLessThanOrEqual(3);
    expect(estimatePortionGrams(findFood('egg')!, { amount: 3 })).toBeGreaterThan(100);
  });

  it('is NaN-safe and never throws on garbage', () => {
    const d = computeNutritionDetailed([null as never, undefined as never, { raw: 'x', name: 'x', amount: NaN, unit: null, grams: NaN, food: null }]);
    expect(Number.isFinite(d.total.calories)).toBe(true);
    expect(d.weightedCoverage).toBeGreaterThanOrEqual(0);
    expect(computeNutritionDetailed(null as never).items).toEqual([]);
  });

  it('ignores absurd weights (> 5 kg) when estimating', () => {
    const food = findFood('paneer')!;
    const d = computeNutritionDetailed([{ raw: '9 kg paneer', name: 'paneer', amount: 9, unit: 'kg', grams: 9000, food }]);
    expect(d.items[0].status).toBe('estimated');
    expect(d.items[0].grams).toBeLessThan(1000);
  });
});
