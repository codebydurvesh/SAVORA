import { describe, expect, it } from 'vitest';
import { formatAmount, parseIngredientLine, parseQuantity, parseRecipeIngredient, scaleQuantity } from '@/lib/food';

describe('parseQuantity', () => {
  it.each([
    // plain, decimals, fractions, mixed numbers
    ['200g', 200, 'g'],
    ['200 g', 200, 'g'],
    ['2.5kg', 2.5, 'kg'],
    ['1.5 cups', 1.5, 'cup'],
    ['1/2 cup', 0.5, 'cup'],
    ['3/4 cup', 0.75, 'cup'],
    ['1 1/2 cups', 1.5, 'cup'],
    ['2 3/4 tbsp', 2.75, 'tbsp'],
    ['1,000 g', 1000, 'g'],
    // unicode fractions
    ['½ tsp', 0.5, 'tsp'],
    ['¼ cup', 0.25, 'cup'],
    ['¾ cup', 0.75, 'cup'],
    ['1½ cups', 1.5, 'cup'],
    ['2 ¼ tsp', 2.25, 'tsp'],
    ['⅓ cup', 1 / 3, 'cup'],
    // ranges -> midpoint
    ['2-3', 2.5, null],
    ['2 to 3 cloves', 2.5, 'clove'],
    ['250-300g', 275, 'g'],
    ['1–2 tbsp', 1.5, 'tbsp'],
    // number words
    ['one cup', 1, 'cup'],
    ['half a cup', 0.5, 'cup'],
    ['a couple of', 2, null],
    ['half a dozen', 6, null],
    // pinches and friends
    ['a pinch', 1, 'pinch'],
    ['pinch of', 1, 'pinch'],
    ['2 pinches', 2, 'pinch'],
    ['a handful', 1, 'handful'],
    ['1 bunch', 1, 'bunch'],
    // multipliers and packs
    ['2 x 400g cans', 800, 'g'],
    ['2x400g', 800, 'g'],
    ['400ml can', 400, 'ml'],
    ['1 can drained', 1, 'can'],
    ['2 cans (400g each)', 800, 'g'],
    ['1 (400 g) can', 400, 'g'],
    // imperial / metric mix
    ['1 lb', 1, 'lb'],
    ['8 oz', 8, 'oz'],
    ['2 fl oz', 2, 'fl_oz'],
    ['500 ml', 500, 'ml'],
    ['1 litre', 1, 'l'],
    // sizes are skipped, remainder ignored
    ['2 large', 2, null],
    ['1 large head', 1, 'head'],
    ['4 cloves minced', 4, 'clove'],
    ['2 tsp freshly ground', 2, 'tsp'],
    ['2 mixed colors', 2, null],
    ['about 2 cups', 2, 'cup'],
  ])('parseQuantity(%j) -> %s %s', (input, amount, unit) => {
    const q = parseQuantity(input);
    expect(q.amount).not.toBeNull();
    expect(q.amount as number).toBeCloseTo(amount, 3);
    expect(q.unit).toBe(unit);
  });

  it.each(['to taste', 'for topping', 'as needed', 'for garnish', 'optional', '', '   '])('%j has no amount', (input) => {
    expect(parseQuantity(input)).toEqual({ amount: null, unit: null });
  });

  it('never throws on garbage', () => {
    for (const bad of [undefined, null, 42, {}, [], NaN] as unknown[]) {
      expect(() => parseQuantity(bad as string)).not.toThrow();
    }
    expect(parseQuantity(3 as unknown as string).amount).toBe(3);
  });
});

describe('parseIngredientLine', () => {
  it('splits quantity, preparation and name', () => {
    const p = parseIngredientLine('2 cups chopped onions');
    expect(p).toMatchObject({ name: 'onions', amount: 2, unit: 'cup', preparation: 'chopped' });
    expect(p.food?.id).toBe('onion');
    expect(p.grams).toBe(320);
  });

  it('understands pack sizes and comma tails', () => {
    const p = parseIngredientLine('1 (400g) can chickpeas, drained');
    expect(p.food?.id).toBe('chickpeas_cooked');
    expect(p.preparation).toBe('drained');
    expect(p.grams).toBe(240); // 60% of the label weight is the drained legume
  });

  it('handles unicode fractions, metric/imperial and "to taste"', () => {
    expect(parseIngredientLine('½ tsp turmeric')).toMatchObject({ amount: 0.5, unit: 'tsp', grams: 1.5 });
    const beef = parseIngredientLine('1 lb ground beef');
    expect(beef.food?.id).toBe('ground_beef');
    expect(beef.grams).toBeCloseTo(453.59, 1);
    const salt = parseIngredientLine('Salt to taste');
    expect(salt).toMatchObject({ amount: null, unit: null, grams: null });
    expect(salt.food?.id).toBe('salt');
  });

  it('scales piece weights by size words', () => {
    expect(parseIngredientLine('3 large eggs').grams).toBe(165); // 3 x 44 g x 1.25
    expect(parseIngredientLine('3 small eggs').grams).toBe(99);
    expect(parseIngredientLine('3 eggs').grams).toBe(132);
  });

  it('keeps unknown foods (food null) but still converts weights', () => {
    const p = parseIngredientLine('200 g tempeh');
    expect(p.food).toBeNull();
    expect(p.grams).toBe(200);
    expect(p.name).toBe('tempeh');
  });

  it('strips bullets and tolerates empty / odd input', () => {
    expect(parseIngredientLine('- 2 tbsp olive oil').food?.id).toBe('olive_oil');
    expect(parseIngredientLine('')).toMatchObject({ amount: null, grams: null, food: null });
    expect(() => parseIngredientLine(undefined as unknown as string)).not.toThrow();
  });

  it('handles "pinch of salt"', () => {
    expect(parseIngredientLine('pinch of salt')).toMatchObject({ amount: 1, unit: 'pinch', name: 'salt' });
  });
});

describe('parseRecipeIngredient', () => {
  it('parses the Recipe.ingredients { name, quantity } shape', () => {
    const p = parseRecipeIngredient('Butter', '4 tbsp melted');
    expect(p).toMatchObject({ name: 'Butter', amount: 4, unit: 'tbsp', preparation: 'melted' });
    expect(p.food?.id).toBe('butter');
    expect(p.grams).toBeCloseTo(56.8, 1);
    expect(p.raw).toBe('4 tbsp melted Butter');
  });

  it('swaps in cooked catalogue variants', () => {
    const q = parseRecipeIngredient('Quinoa', '1 cup cooked');
    expect(q.food?.id).toBe('quinoa_cooked');
    expect(q.grams).toBe(185);
    expect(parseRecipeIngredient('Chickpeas', '1 can drained')).toMatchObject({ grams: 240 });
    expect(parseRecipeIngredient('Chickpeas', '1 can drained').food?.id).toBe('chickpeas_cooked');
    expect(parseRecipeIngredient('Rice', '1 cup').food?.id).toBe('rice'); // raw by default
  });

  it('treats vague quantities as no amount', () => {
    const p = parseRecipeIngredient('Fresh berries', 'for topping');
    expect(p.amount).toBeNull();
    expect(p.grams).toBeNull();
    expect(p.food?.id).toBe('mixed_berries');
  });

  it('resolves "A or B" names', () => {
    expect(parseRecipeIngredient('Chicken or tofu', '500g cubed').food?.id).toBe('chicken');
    expect(parseRecipeIngredient('Pancetta or bacon', '200g diced').food?.id).toBe('bacon');
    expect(parseRecipeIngredient('Salt and pepper', 'to taste').food?.id).toBe('salt');
  });

  it('falls back to parsing the name when the quantity is empty', () => {
    const p = parseRecipeIngredient('2 eggs', '');
    expect(p.amount).toBe(2);
    expect(p.food?.id).toBe('egg');
  });

  it('tolerates dirty input', () => {
    expect(() => parseRecipeIngredient(null as unknown as string, undefined as unknown as string)).not.toThrow();
    expect(parseRecipeIngredient('Milk', 2 as unknown as string).amount).toBe(2);
  });
});

describe('formatAmount / scaleQuantity', () => {
  it('formats common fractions', () => {
    expect(formatAmount(1.5)).toBe('1 1/2');
    expect(formatAmount(0.25)).toBe('1/4');
    expect(formatAmount(1 / 3)).toBe('1/3');
    expect(formatAmount(3)).toBe('3');
    expect(formatAmount(150)).toBe('150');
  });

  it('scales quantities for servings changes', () => {
    expect(scaleQuantity('1 1/2 cups', 2)).toBe('3 cups');
    expect(scaleQuantity('200g', 1.5)).toBe('300g');
    expect(scaleQuantity('2-3 cloves', 2)).toBe('4-6 cloves');
    expect(scaleQuantity('to taste', 3)).toBe('to taste');
    expect(scaleQuantity('1/2 tsp', 3)).toBe('1 1/2 tsp');
  });
});
