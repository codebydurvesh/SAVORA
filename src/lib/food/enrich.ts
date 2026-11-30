/**
 * enrichRecipe - the one-call pipeline used when a recipe is created, updated or seeded.
 *
 *   ingredients[{name, quantity}]  ->  parseRecipeIngredient (amount, unit, grams, food)
 *                                  ->  computeNutrition  (total, per serving, coverage 0-1)
 *                                  ->  detectAllergens   (EU-14)
 *                                  ->  classifyDiets     (upward-closed diet tags)
 *                                  ->  estimateCost      (INR, total + per serving)
 *
 * Guarantees:
 *  - NEVER throws. Each stage is isolated; a failing stage falls back to a neutral value. Garbage input
 *    (undefined list, null entries, numeric quantity, servings 0 / NaN / "4") is tolerated.
 *  - The returned `ingredients` echo the input `name` and `quantity` VERBATIM, same order and same count
 *    (null / non-object entries become { name: '', quantity: '' }). Parsed extras (amount, unit, grams,
 *    foodId) are only present when known. Normalised names live in ParsedIngredient only.
 *  - Unknown ingredients lower `nutrition.coverage` (a 0-1 fraction); they never cause errors.
 *  - `servings` that is not a positive finite number is treated as 1.
 */
import { detectAllergens } from './allergens';
import { classifyDiets } from './diets';
import { roundNutrients, scaleNutrients, ZERO_NUTRIENTS } from './nutrients';
import { computeNutrition } from './nutrition';
import { estimateCost } from './pricing';
import { parseRecipeIngredient } from './parse';
import type { AllergenId, DietId, Nutrients, ParsedIngredient } from './types';

type EnrichedIngredient = { name: string; quantity: string; amount?: number; unit?: string; grams?: number; foodId?: string };

export function enrichRecipe(r: { ingredients: { name: string; quantity: string }[]; servings: number }): {
  ingredients: EnrichedIngredient[];
  nutrition: { perServing: Nutrients; total: Nutrients; coverage: number; computedAt: Date };
  allergens: AllergenId[];
  dietTags: DietId[];
  estimatedCost: { total: number; perServing: number; currency: 'INR' };
} {
  const rawList: unknown[] = Array.isArray(r?.ingredients) ? (r.ingredients as unknown[]) : [];
  const servingsNum = Number(r?.servings);
  const servings = Number.isFinite(servingsNum) && servingsNum > 0 ? servingsNum : 1;

  const out: EnrichedIngredient[] = [];
  const parsed: ParsedIngredient[] = [];
  for (const item of rawList) {
    const obj = item && typeof item === 'object' ? (item as { name?: unknown; quantity?: unknown }) : {};
    const name = typeof obj.name === 'string' ? obj.name : obj.name == null ? '' : String(obj.name);
    const quantity = typeof obj.quantity === 'string' ? obj.quantity : obj.quantity == null ? '' : String(obj.quantity);
    const row: EnrichedIngredient = { name, quantity };
    try {
      if (name.trim() || quantity.trim()) {
        const p = parseRecipeIngredient(name, quantity);
        parsed.push(p);
        if (typeof p.amount === 'number' && Number.isFinite(p.amount)) row.amount = p.amount;
        if (p.unit) row.unit = p.unit;
        if (typeof p.grams === 'number' && Number.isFinite(p.grams)) row.grams = p.grams;
        if (p.food) row.foodId = p.food.id;
      }
    } catch {
      /* keep the verbatim row */
    }
    out.push(row);
  }

  let total: Nutrients = { ...ZERO_NUTRIENTS };
  let coverage = 0;
  try {
    const n = computeNutrition(parsed);
    total = n.total;
    coverage = n.coverage;
  } catch {
    /* neutral defaults */
  }

  let allergens: AllergenId[] = [];
  try {
    allergens = detectAllergens(parsed).allergens;
  } catch {
    /* none */
  }

  let dietTags: DietId[] = [];
  try {
    dietTags = classifyDiets(parsed, { servings });
  } catch {
    /* none */
  }

  let costTotal = 0;
  try {
    costTotal = estimateCost(parsed).total;
  } catch {
    /* 0 */
  }

  const roundedTotal = roundNutrients(total, 1);
  return {
    ingredients: out,
    nutrition: {
      perServing: roundNutrients(scaleNutrients(total, 1 / servings), 1),
      total: roundedTotal,
      coverage,
      computedAt: new Date(),
    },
    allergens,
    dietTags,
    estimatedCost: {
      total: Math.round(costTotal * 100) / 100,
      perServing: Math.round((costTotal / servings) * 100) / 100,
      currency: 'INR',
    },
  };
}
