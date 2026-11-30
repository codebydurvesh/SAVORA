import { describe, expect, it } from 'vitest';
import { findFood } from '@/lib/food';
import { analyzeRecipe, analyzeText, buildAnalysis, normaliseServings, parseTextEntries } from '@/features/nutrition/lib/analyzer';
import { cookYield, isListedWater } from '@/features/nutrition/data/cook-yield';
import { recipeBadgeData, recipeNutriScore } from '@/features/nutrition/lib/recipe-score';
import type { AiEstimate } from '@/features/nutrition/types';

const kcal100 = (name: string) => findFood(name)!.per100g.calories;

describe('analyzeText', () => {
  it('totals equal the sum of per100g x grams (derived from the food database at runtime)', () => {
    const a = analyzeText('200 g paneer\n100 g basmati rice', 2);
    const expected = (kcal100('paneer') * 200 + kcal100('basmati rice') * 100) / 100;
    expect(a.total.calories).toBeCloseTo(expected, 0);
    expect(a.perServing.calories).toBeCloseTo(expected / 2, 0);
    expect(a.items.map((i) => i.status)).toEqual(['matched', 'matched']);
    expect(a.meta.engine).toBe('rules');
  });

  it('lists unknown ingredients, lowers coverage and hides the Nutri-Score when coverage is low', () => {
    const a = analyzeText('2 cups zzzfruit leaves\n20 g paneer', 1);
    expect(a.unknown).toEqual(['zzzfruit leaves']);
    expect(a.coverage.unknown).toBe(1);
    expect(a.coverage.score).toBeLessThan(0.6);
    expect(a.nutriScore).toBeNull();
    expect(a.warnings.join(' ')).toMatch(/not recognised/);
  });

  it('flags estimated quantities instead of dropping the line ("salt to taste")', () => {
    const a = analyzeText('200 g paneer\nsalt to taste', 1);
    const salt = a.items.find((i) => i.foodId === 'salt');
    expect(salt?.status).toBe('estimated_qty');
    expect(salt?.grams).toBe(1.5);
    expect(a.total.sodium).toBeGreaterThan(findFood('paneer')!.per100g.sodium * 2);
    expect(a.coverage.estimated).toBe(1);
  });

  it('skips unknown vague lines and survives empty / garbage input', () => {
    expect(analyzeText('zzzgarnish for garnish', 1).items[0].status).toBe('skipped');
    const empty = analyzeText('', 1);
    expect(empty.items).toHaveLength(0);
    expect(empty.perServing.calories).toBe(0);
    expect(empty.warnings.join(' ')).toMatch(/No ingredients/);
    expect(() => analyzeText(null as never, NaN)).not.toThrow();
  });

  it('normalises servings', () => {
    expect(normaliseServings(0)).toBe(1);
    expect(normaliseServings('4')).toBe(4);
    expect(normaliseServings(1000)).toBe(100);
    expect(normaliseServings(NaN)).toBe(1);
  });

  it('computes macro percentages and an FDA-style label', () => {
    const a = analyzeText('100 g paneer\n50 g basmati rice', 1);
    expect(a.macroPct.protein + a.macroPct.carbs + a.macroPct.fat).toBeGreaterThanOrEqual(98);
    expect(a.label.rows).toHaveLength(8);
    expect(a.label.calories % 5).toBe(0);
  });
});

describe('cooked weight (water balance) and Nutri-Score basis', () => {
  it('dry rice with no water listed gains ~2.3x weight', () => {
    const a = analyzeText('200 g basmati rice', 1);
    expect(a.cookedGrams).toBeGreaterThan(a.rawGrams * 2.2);
    expect(a.cookedGrams).toBeLessThan(a.rawGrams * 2.4);
  });

  it('listed water already covers the uptake (dal + plenty of water -> cooked == raw)', () => {
    const a = analyzeText('100 g toor dal\n500 ml water', 2);
    expect(a.cookedGrams).toBe(a.rawGrams);
  });

  it('a dal dish is rated on cooked weight: per-100 g energy is far lower than on dry weight', () => {
    const dry = analyzeText('100 g toor dal', 1);
    expect(dry.cookedGrams).toBeGreaterThan(dry.rawGrams * 2);
    const per100 = dry.nutriScore!.per100.calories;
    expect(per100).toBeLessThan((kcal100('toor dal') * 100) / dry.rawGrams / 1.9); // dry basis would be the raw kcal/100 g
    expect(['A', 'B']).toContain(dry.nutriScore!.grade);
  });

  it('cooked / canned foods are not multiplied', () => {
    expect(cookYield('cooked rice', findFood('rice'))).toBe(1);
    expect(cookYield('basmati rice', findFood('rice'))).toBeGreaterThan(2);
    expect(cookYield('onion', findFood('onion'))).toBe(1);
    expect(isListedWater('water', findFood('water'))).toBe(true);
    expect(isListedWater('vegetable stock', null)).toBe(true);
    expect(isListedWater('coconut milk', null)).toBe(false);
  });

  it('serving weight = cooked weight / servings', () => {
    const a = analyzeText('200 g basmati rice', 2);
    expect(a.servingGrams).toBeCloseTo(a.cookedGrams / 2, 0);
  });
});

describe('analyzeRecipe + card badges (one pipeline)', () => {
  const recipe = {
    servings: 4,
    category: 'Lunch',
    ingredients: [
      { name: 'Toor dal', quantity: '1 cup' },
      { name: 'Onion', quantity: '1 large' },
      { name: 'Ghee', quantity: '1 tbsp' },
      { name: 'Salt', quantity: 'to taste' },
    ],
  };

  it('re-parses the ingredient lines (stored grams / foodId are not trusted)', () => {
    const withBadStored = { ...recipe, ingredients: recipe.ingredients.map((i) => ({ ...i, grams: 99999, foodId: 'nope' })) };
    expect(analyzeRecipe(withBadStored).total.calories).toBe(analyzeRecipe(recipe).total.calories);
  });

  it('card badge data equals the analyzer result', () => {
    const a = analyzeRecipe(recipe);
    const b = recipeBadgeData(recipe, 'test-1');
    expect(b?.caloriesPerServing).toBe(Math.round(a.perServing.calories));
    expect(b?.nutriScore?.grade).toBe(a.nutriScore?.grade);
    expect(recipeNutriScore(recipe, 'test-1')).toEqual(a.nutriScore);
    expect(recipeBadgeData({ ingredients: [] })).toBeNull();
  });

  it('Beverage category uses the beverage Nutri-Score table', () => {
    const drink = { servings: 1, category: 'Beverage', ingredients: [{ name: 'Milk', quantity: '1 cup' }, { name: 'Sugar', quantity: '2 tbsp' }] };
    expect(analyzeRecipe(drink).nutriScore?.kind).toBe('beverage');
    expect(analyzeRecipe({ ...drink, category: 'Lunch' }).nutriScore?.kind).toBe('food');
  });
});

describe('AI estimates are merged by the same pipeline', () => {
  it('replaces unknown lines, flags confidence and recomputes totals / coverage', () => {
    const entries = parseTextEntries('100 g paneer\n150 g zzzfruit leaves');
    const rules = buildAnalysis(entries, { servings: 1 });
    expect(rules.unknown).toHaveLength(1);
    const est: AiEstimate = {
      index: 1,
      name: 'Moringa leaves',
      grams: 150,
      per100g: { calories: 64, protein: 9.4, carbs: 8.3, fat: 1.4, fiber: 2, sugar: 0, sodium: 9, saturatedFat: 0.3, cholesterol: 0 },
      confidence: 'medium',
    };
    const ai = buildAnalysis(entries, { servings: 1, ai: new Map([[1, est]]), meta: { engine: 'ai', aiItems: 1 } });
    expect(ai.items[1].status).toBe('ai');
    expect(ai.items[1].confidence).toBe('medium');
    expect(ai.unknown).toEqual([]);
    expect(ai.total.calories).toBeCloseTo(rules.total.calories + 96, 0);
    expect(ai.coverage.ai).toBe(1);
    expect(ai.coverage.score).toBeGreaterThan(rules.coverage.score);
    expect(ai.coverage.score).toBeLessThan(1); // AI items count at 0.6, never 1
    expect(ai.meta.engine).toBe('ai');
  });
});
