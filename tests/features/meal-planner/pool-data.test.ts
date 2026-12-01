import { describe, expect, it } from 'vitest';
import { plannerPoolRecipes } from '@/features/meal-planner/data/plannerPool';
import { eligibility, makeEligibility, toPlannerRecipe } from '@/features/meal-planner/lib/pool';
import { SLOT_ORDER } from '@/features/meal-planner/lib/config';
import { enrichRecipe } from '@/lib/food';
import { recipeSeedData } from '@/lib/seed/data/recipes';
import { recipeImageUrl } from '@/lib/seed/recipe-image';

const enriched = plannerPoolRecipes.map((r) => ({ raw: r, e: enrichRecipe({ ingredients: r.ingredients, servings: r.servings }) }));
const planner = enriched.map(({ raw, e }, i) =>
  toPlannerRecipe({
    _id: String(i),
    title: raw.title,
    image: raw.image,
    category: raw.category,
    cuisine: raw.cuisine,
    prepTime: raw.prepTime,
    cookTime: raw.cookTime,
    difficulty: raw.difficulty,
    servings: raw.servings,
    dietType: raw.dietType,
    dietTags: e.dietTags,
    allergens: e.allergens,
    nutrition: e.nutrition,
    estimatedCost: e.estimatedCost,
    ingredients: e.ingredients,
  })
);

describe('planner pool data (data-quality gate)', () => {
  it('has unique titles that do not collide with the core seed recipes', () => {
    const titles = plannerPoolRecipes.map((r) => r.title.toLowerCase());
    expect(new Set(titles).size).toBe(titles.length);
    const core = new Set(recipeSeedData.map((r) => r.title.toLowerCase()));
    for (const t of titles) expect(core.has(t)).toBe(false);
    expect(plannerPoolRecipes.length).toBeGreaterThanOrEqual(34);
  });

  it('every recipe has cuisine, tags, steps, a planner-pool tag and its own local photo named after its title', () => {
    for (const r of plannerPoolRecipes) {
      expect(r.cuisine.length).toBeGreaterThan(2);
      expect(r.tags).toContain('planner-pool');
      expect(r.steps.length).toBeGreaterThanOrEqual(2);
      expect(r.ingredients.length).toBeGreaterThanOrEqual(2);
      expect(r.title.length).toBeLessThanOrEqual(100);
      expect(r.description.length).toBeLessThanOrEqual(500);
      expect(r.image.url, r.title).toBe(recipeImageUrl(r.title));
    }
  });

  it('every ingredient is recognised and weighed (coverage >= 0.9), so cost and nutrition are real', () => {
    for (const { raw, e } of enriched) {
      expect(e.nutrition.coverage, raw.title).toBeGreaterThanOrEqual(0.9);
      expect(e.estimatedCost.perServing, raw.title).toBeGreaterThan(0);
      expect(e.estimatedCost.perServing, raw.title).toBeLessThan(120);
      expect(e.nutrition.perServing.calories, raw.title).toBeGreaterThan(50);
      expect(e.nutrition.perServing.calories, raw.title).toBeLessThan(900);
    }
    expect(planner.every(Boolean)).toBe(true);
  });

  it('contains the recipes other features rely on (C33)', () => {
    const titles = plannerPoolRecipes.map((r) => r.title);
    for (const needle of [/palak paneer/i, /paneer bhurji/i, /dal tadka/i, /aloo matar/i, /vegetable pulao/i, /masala bread toast/i, /banana pancakes|banana.*shake/i, /tomato soup/i]) {
      expect(titles.some((t) => needle.test(t)), String(needle)).toBe(true);
    }
  });

  it('the demo profile (vegetarian, no peanuts, no mushroom / bitter gourd) gets >= 8 natural matches per slot', () => {
    const ec = makeEligibility('Balanced', { dietType: 'vegetarian', allergens: ['peanuts'], dislikes: ['bitter gourd', 'mushroom'] }, 'intermediate');
    for (const slot of SLOT_ORDER) {
      const natural = planner.filter((r) => r && eligibility(r, slot, ec) === 1);
      expect(natural.length, slot).toBeGreaterThanOrEqual(8);
    }
  });

  it('vegan and keto modes have a workable pool for the three main slots', () => {
    const vegan = makeEligibility('Vegan', { dietType: 'none', allergens: [], dislikes: [] });
    const keto = makeEligibility('Keto', { dietType: 'none', allergens: [], dislikes: [] });
    for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
      expect(planner.filter((r) => r && eligibility(r, slot, vegan) > 0).length, `vegan ${slot}`).toBeGreaterThanOrEqual(5);
      expect(planner.filter((r) => r && eligibility(r, slot, keto) > 0).length, `keto ${slot}`).toBeGreaterThanOrEqual(3);
    }
  });
});
