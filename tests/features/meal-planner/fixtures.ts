import { mulberry32, type Slot, type Targets } from '@/features/meal-planner/lib/config';
import { prepareProblem, type PrepareInput } from '@/features/meal-planner/lib/setup';
import type { Constraints, PlannerRecipe } from '@/features/meal-planner/types';

const ZERO = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };

export function makeRecipe(o: Partial<PlannerRecipe> & { id: string }): PlannerRecipe {
  return {
    title: o.id,
    category: 'Lunch',
    cuisine: 'Indian',
    minutes: 30,
    difficulty: 'Easy',
    servings: 2,
    perServing: { ...ZERO, calories: 500, protein: 20, carbs: 60, fat: 15, fiber: 8, sodium: 500, sugar: 6 },
    grossPS: 40,
    lines: [],
    allergens: [],
    dietTags: ['vegetarian'],
    legacyDiet: 'Balanced',
    ingredientNames: [],
    coverage: 0.9,
    ...o,
  };
}

const CUISINES = ['Indian', 'Italian', 'Mexican', 'Thai', 'Mediterranean'];

/** Deterministic pool of `n` synthetic recipes spread over the four slots. */
export function syntheticPool(n = 44, seed = 7): PlannerRecipe[] {
  const rng = mulberry32(seed);
  const out: PlannerRecipe[] = [];
  const mix: [string, number, number, number][] = [
    ['Breakfast', 0.23, 260, 430],
    ['Lunch', 0.3, 480, 760],
    ['Dinner', 0.3, 480, 760],
    ['Snack', 0.17, 110, 260],
  ];
  let id = 0;
  for (const [cat, share, lo, hi] of mix) {
    for (let i = 0; i < Math.round(n * share); i++) {
      const kcal = lo + rng() * (hi - lo);
      const vegan = rng() < 0.3;
      const veg = vegan || rng() < 0.5;
      const keto = rng() < 0.15;
      const peanuts = rng() < 0.1;
      const milk = !vegan && rng() < 0.35;
      const nLines = 3 + Math.floor(rng() * 4);
      const lines = Array.from({ length: nLines }, (_, k) => {
        const staple = k >= nLines - 1;
        const foodId = staple ? `sp${Math.floor(rng() * 4)}` : `f${Math.floor(rng() * 24)}`;
        return {
          foodId,
          name: foodId,
          grams: 20 + rng() * 120,
          pricePerG: 0.02 + rng() * 0.1,
          category: staple ? 'spice_herb' : 'vegetable',
          staple,
        };
      });
      out.push(
        makeRecipe({
          id: `r${id++}`,
          title: `${cat} ${i}`,
          category: cat,
          cuisine: CUISINES[Math.floor(rng() * CUISINES.length)],
          minutes: 10 + Math.floor(rng() * 60),
          difficulty: rng() < 0.15 ? 'Hard' : 'Easy',
          perServing: { ...ZERO, calories: kcal, protein: kcal * (0.03 + rng() * 0.04), carbs: kcal * (keto ? 0.04 : 0.1 + rng() * 0.1), fat: kcal * (keto ? 0.08 : 0.025 + rng() * 0.02), fiber: 3 + rng() * 9, sodium: 200 + rng() * 900, sugar: 2 + rng() * 14 },
          grossPS: 12 + rng() * 55,
          lines,
          allergens: [...(peanuts ? (['peanuts'] as const) : []), ...(milk ? (['milk'] as const) : [])],
          dietTags: [...(vegan ? (['vegan', 'vegetarian', 'dairy_free'] as const) : veg ? (['vegetarian'] as const) : []), ...(keto ? (['keto'] as const) : [])],
          ingredientNames: lines.map((l) => l.foodId),
          proteinFood: lines[0].foodId,
        })
      );
    }
  }
  return out;
}

export const NO_CONSTRAINTS: Constraints = { dietType: 'none', allergens: [], dislikes: [] };
export const TARGETS: Targets = { calories: 2000, protein: 90, carbs: 250, fat: 65 };

export function prep(overrides: Partial<PrepareInput> & { slots?: Slot[] } = {}) {
  const { slots, ...rest } = overrides;
  return prepareProblem({
    recipes: syntheticPool(),
    diet: 'Balanced',
    settings: { householdSize: 2, slots: slots ?? ['breakfast', 'lunch', 'dinner'], priority: 'balanced', fastDays: [1, 4], constraints: NO_CONSTRAINTS },
    targets: TARGETS,
    budget: 3500,
    ...rest,
  });
}

// ---------------------------------------------------------------------------------------------------------
// DB fixtures (API tests)
// ---------------------------------------------------------------------------------------------------------
import { Types } from 'mongoose';
import { Recipe } from '@/models/Recipe';

/** Inserts `pool` as real Recipe documents (already "enriched": no catalogue needed). Returns id by synthetic id. */
export async function insertRecipes(pool: PlannerRecipe[], author = new Types.ObjectId()): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const r of pool) {
    const doc = await Recipe.create({
      title: r.title,
      description: `${r.title} fixture`,
      image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
      ingredients: r.lines.length
        ? r.lines.map((l) => ({ name: l.name, quantity: `${Math.round(l.grams * r.servings)} g`, foodId: l.foodId, grams: l.grams * r.servings }))
        : [{ name: 'Rice', quantity: '100 g' }],
      steps: [{ stepNumber: 1, instruction: 'Cook.' }],
      prepTime: Math.round(r.minutes / 2),
      cookTime: r.minutes - Math.round(r.minutes / 2),
      servings: r.servings,
      difficulty: r.difficulty,
      category: r.category,
      dietType: r.legacyDiet,
      cuisine: r.cuisine,
      tags: ['fixture'],
      source: 'seed',
      author,
      allergens: r.allergens,
      dietTags: r.dietTags,
      nutrition: { perServing: r.perServing, total: r.perServing, coverage: r.coverage, computedAt: new Date() },
      estimatedCost: { total: r.grossPS * r.servings, perServing: r.grossPS, currency: 'INR' },
    });
    ids.set(r.id, String(doc._id));
  }
  return ids;
}
