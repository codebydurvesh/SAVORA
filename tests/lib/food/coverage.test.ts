/**
 * Does the knowledge base cover the data the app actually ships with?
 * Fixture: tests/lib/food/fixtures/seed-ingredients.ts (extracted from the legacy seeders by script).
 */
import { describe, expect, it } from 'vitest';
import { enrichRecipe, findFood, parseRecipeIngredient } from '@/lib/food';
import { SEED_RECIPES, SEED_STORE_INGREDIENTS } from './fixtures/seed-ingredients';

const recipeIngredients = SEED_RECIPES.flatMap((r) => r.ingredients);
const uniqueNames = [...new Set(recipeIngredients.map((i) => i.name))];

describe('seed data coverage', () => {
  it('fixture sanity: 18 recipes, 100+ ingredient lines, 45 store ingredients', () => {
    expect(SEED_RECIPES).toHaveLength(18);
    expect(recipeIngredients.length).toBeGreaterThan(100);
    expect(SEED_STORE_INGREDIENTS).toHaveLength(45);
  });

  it('resolves at least 90% of the seed RECIPE ingredient names through findFood', () => {
    const misses = uniqueNames.filter((n) => !findFood(n));
    const rate = 1 - misses.length / uniqueNames.length;
    expect(rate, `unresolved: ${misses.join(', ') || 'none'}`).toBeGreaterThanOrEqual(0.9);
  });

  it('resolves EVERY store-catalogue ingredient name', () => {
    const misses = SEED_STORE_INGREDIENTS.filter((n) => !findFood(n));
    expect(misses).toEqual([]);
  });

  it('finds the right food for the tricky seed names', () => {
    const expected: Record<string, string> = {
      'Pancetta or bacon': 'bacon',
      'Chicken or tofu': 'chicken',
      'Salt and pepper': 'salt',
      'Peas and carrots': 'mixed_vegetables',
      'Ice cubes': 'water',
      'Large shrimp': 'shrimp',
      'Frozen mixed berries': 'mixed_berries',
      'Kalamata olives': 'olive',
      'Taco shells': 'taco_shells',
      'Balsamic glaze': 'balsamic',
      'Green curry paste': 'green_curry_paste',
      'Sourdough bread': 'bread',
      'Ground beef': 'ground_beef',
      'Arborio rice': 'arborio_rice',
    };
    for (const [name, id] of Object.entries(expected)) expect(findFood(name)?.id, name).toBe(id);
  });

  it('turns at least 90% of the seed ingredient LINES into grams (nutrition needs weights)', () => {
    const parsed = recipeIngredients.map((i) => parseRecipeIngredient(i.name, i.quantity));
    const withWeight = parsed.filter((p) => p.grams !== null);
    const vague = parsed.filter((p) => p.amount === null); // "to taste", "for topping"
    expect((withWeight.length + vague.length) / parsed.length).toBeGreaterThanOrEqual(0.9);
    expect(parsed.every((p) => p.food !== null)).toBe(true);
  });

  describe.each(SEED_RECIPES.map((r) => [r.title, r] as const))('%s', (_title, recipe) => {
    const e = enrichRecipe({ servings: recipe.servings, ingredients: recipe.ingredients });

    it('enriches with full coverage and plausible calories per serving', () => {
      expect(e.ingredients).toHaveLength(recipe.ingredients.length);
      expect(e.nutrition.coverage).toBeGreaterThanOrEqual(0.9);
      expect(e.nutrition.perServing.calories).toBeGreaterThan(40);
      expect(e.nutrition.perServing.calories).toBeLessThan(1800);
      expect(e.estimatedCost.total).toBeGreaterThan(0);
    });
  });

  it('classifies a few seed recipes sensibly', () => {
    const by = (title: string) => {
      const r = SEED_RECIPES.find((x) => x.title === title)!;
      return enrichRecipe({ servings: r.servings, ingredients: r.ingredients });
    };
    expect(by('Vegetable Stir Fry').dietTags).toContain('vegan');
    expect(by('Greek Salad').dietTags).toContain('vegetarian');
    expect(by('Greek Salad').allergens).toContain('milk');
    expect(by('Shrimp Scampi').allergens).toEqual(expect.arrayContaining(['crustaceans', 'milk', 'gluten']));
    expect(by('Shrimp Scampi').dietTags).toContain('pescatarian');
    expect(by('Shrimp Scampi').dietTags).not.toContain('vegetarian');
    expect(by('Chicken Tikka Masala').dietTags).not.toContain('pescatarian');
    expect(by('Spaghetti Carbonara').allergens).toEqual(expect.arrayContaining(['gluten', 'eggs', 'milk']));
    expect(by('Classic Pancakes').dietTags).not.toContain('vegetarian'); // eggs
  });
});
