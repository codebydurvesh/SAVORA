import { describe, expect, it } from 'vitest';
import { enrichRecipe } from '@/lib/food';

const pancakes = {
  servings: 4,
  ingredients: [
    { name: 'All-purpose flour', quantity: '2 cups' },
    { name: 'Milk', quantity: '1.5 cups' },
    { name: 'Eggs', quantity: '2 large' },
    { name: 'Sugar', quantity: '3 tbsp' },
    { name: 'Baking powder', quantity: '2 tsp' },
    { name: 'Butter', quantity: '4 tbsp melted' },
  ],
};

describe('enrichRecipe - smoke test', () => {
  const r = enrichRecipe(pancakes);

  it('echoes name and quantity verbatim, same order and count', () => {
    expect(r.ingredients.map((i) => [i.name, i.quantity])).toEqual(pancakes.ingredients.map((i) => [i.name, i.quantity]));
  });

  it('adds parsed extras only when known', () => {
    expect(r.ingredients[0]).toMatchObject({ amount: 2, unit: 'cup', grams: 250, foodId: 'maida' });
    expect(r.ingredients[2]).toMatchObject({ amount: 2, grams: 110, foodId: 'egg' });
    expect(r.ingredients[2].unit).toBeUndefined();
  });

  it('computes nutrition with a 0-1 coverage fraction', () => {
    expect(r.nutrition.coverage).toBe(1);
    expect(r.nutrition.total.calories).toBeGreaterThan(1200);
    expect(r.nutrition.total.calories).toBeLessThan(2200);
    expect(r.nutrition.perServing.calories).toBeCloseTo(r.nutrition.total.calories / 4, 0);
    expect(r.nutrition.computedAt).toBeInstanceOf(Date);
  });

  it('detects allergens and diet tags', () => {
    expect(r.allergens).toEqual(['gluten', 'eggs', 'milk']);
    expect(r.dietTags).toContain('eggetarian');
    expect(r.dietTags).not.toContain('vegetarian'); // contains egg
    expect(r.dietTags).not.toContain('vegan');
  });

  it('estimates cost in INR', () => {
    expect(r.estimatedCost.currency).toBe('INR');
    expect(r.estimatedCost.total).toBeGreaterThan(20);
    expect(r.estimatedCost.total).toBeLessThan(150);
    expect(r.estimatedCost.perServing).toBeCloseTo(r.estimatedCost.total / 4, 1);
  });
});

describe('enrichRecipe - unknown ingredients lower coverage but never throw', () => {
  it('coverage drops when an ingredient is unknown', () => {
    const r = enrichRecipe({
      servings: 2,
      ingredients: [
        { name: 'Paneer', quantity: '200g' },
        { name: 'Dragonfruit nectar', quantity: '1 cup' },
        { name: 'Mystery powder', quantity: '2 tbsp' },
        { name: 'Onion', quantity: '1 large' },
      ],
    });
    expect(r.nutrition.coverage).toBe(0.5);
    expect(r.ingredients[1]).toMatchObject({ name: 'Dragonfruit nectar', quantity: '1 cup' });
    expect(r.ingredients[1].foodId).toBeUndefined();
    expect(r.estimatedCost.total).toBeGreaterThan(0);
  });

  it('vegan recipes carry upward-closed tags', () => {
    const r = enrichRecipe({
      servings: 4,
      ingredients: [
        { name: 'Broccoli florets', quantity: '2 cups' },
        { name: 'Carrots', quantity: '2 sliced' },
        { name: 'Soy sauce', quantity: '3 tbsp' },
        { name: 'Sesame oil', quantity: '2 tbsp' },
      ],
    });
    expect(r.dietTags).toEqual(expect.arrayContaining(['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'dairy_free']));
    expect(r.allergens).toEqual(['gluten', 'soy', 'sesame']);
  });
});

describe('enrichRecipe - garbage input', () => {
  it('survives missing / null / odd ingredients', () => {
    expect(() => enrichRecipe({ servings: 2 } as never)).not.toThrow();
    expect(() => enrichRecipe(undefined as never)).not.toThrow();
    expect(() => enrichRecipe(null as never)).not.toThrow();
    const r = enrichRecipe({ servings: 2, ingredients: [null, undefined, 5, 'milk', {}, { name: 42, quantity: 7 }] as never });
    expect(r.ingredients).toHaveLength(6);
    expect(r.ingredients[0]).toEqual({ name: '', quantity: '' });
    expect(r.ingredients[5]).toMatchObject({ name: '42', quantity: '7' });
  });

  it('empty recipe gives neutral values', () => {
    const r = enrichRecipe({ servings: 4, ingredients: [] });
    expect(r.ingredients).toEqual([]);
    expect(r.nutrition.coverage).toBe(0);
    expect(r.nutrition.total.calories).toBe(0);
    expect(r.allergens).toEqual([]);
    expect(r.dietTags).toEqual([]);
    expect(r.estimatedCost).toEqual({ total: 0, perServing: 0, currency: 'INR' });
  });

  it('accepts a numeric quantity', () => {
    const r = enrichRecipe({ servings: 1, ingredients: [{ name: 'Eggs', quantity: 2 as unknown as string }] });
    expect(r.ingredients[0]).toMatchObject({ name: 'Eggs', quantity: '2', amount: 2, foodId: 'egg' });
  });

  it.each([0, -3, NaN, Infinity, undefined, null, 'abc'])('treats servings=%s as 1', (servings) => {
    const r = enrichRecipe({ servings: servings as number, ingredients: [{ name: 'Paneer', quantity: '100g' }] });
    expect(r.nutrition.perServing.calories).toBeCloseTo(r.nutrition.total.calories, 5);
    expect(r.estimatedCost.perServing).toBe(r.estimatedCost.total);
  });

  it('coerces numeric-string servings ("4")', () => {
    const r = enrichRecipe({ servings: '4' as unknown as number, ingredients: [{ name: 'Paneer', quantity: '400g' }] });
    expect(r.nutrition.perServing.calories).toBeCloseTo(r.nutrition.total.calories / 4, 0);
  });
});
