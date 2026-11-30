/**
 * Recipe nutrition maths.
 *
 * Each ingredient with a KNOWN food and a KNOWN weight contributes `per100g * grams / 100`; everything is summed.
 * Ingredients that cannot be computed (food not in the catalogue, or no way to turn the quantity into grams)
 * are listed in `unknown` and lower `coverage`.
 *
 * `coverage` is a 0-1 FRACTION (not a percentage): computed lines / countable lines, rounded to 2 decimals.
 * A line is "countable" unless it is explicitly negligible ("salt to taste", "for garnish", "optional") - those
 * contribute nothing and neither help nor hurt coverage. Coverage is 0 when nothing could be computed.
 */
import { addNutrients, scaleNutrients, ZERO_NUTRIENTS } from './nutrients';
import { isVagueQuantity } from './parse';
import type { Nutrients, ParsedIngredient } from './types';

export interface IngredientNutrition {
  name: string;
  /** 'computed' | 'unknown' (no food / no weight) | 'negligible' (to taste, garnish, optional) */
  status: 'computed' | 'unknown' | 'negligible';
  grams: number | null;
  foodId: string | null;
  nutrients: Nutrients | null;
}

/** Per-ingredient breakdown (used for "where do my calories come from" views). */
export function computeNutritionBreakdown(ings: ParsedIngredient[]): IngredientNutrition[] {
  const out: IngredientNutrition[] = [];
  for (const ing of Array.isArray(ings) ? ings : []) {
    if (!ing || typeof ing !== 'object') continue;
    const name = String(ing.name ?? ing.raw ?? '');
    if (ing.amount === null && isVagueQuantity(String(ing.raw ?? ''))) {
      out.push({ name, status: 'negligible', grams: null, foodId: ing.food?.id ?? null, nutrients: null });
    } else if (ing.food && typeof ing.grams === 'number' && Number.isFinite(ing.grams) && ing.grams >= 0) {
      out.push({
        name,
        status: 'computed',
        grams: ing.grams,
        foodId: ing.food.id,
        nutrients: scaleNutrients(ing.food.per100g, ing.grams / 100),
      });
    } else {
      out.push({ name, status: 'unknown', grams: ing.grams ?? null, foodId: ing.food?.id ?? null, nutrients: null });
    }
  }
  return out;
}

export function computeNutrition(ings: ParsedIngredient[]): { total: Nutrients; unknown: string[]; coverage: number } {
  let total: Nutrients = { ...ZERO_NUTRIENTS };
  const unknown: string[] = [];
  let computed = 0;
  let countable = 0;
  for (const row of computeNutritionBreakdown(ings)) {
    if (row.status === 'negligible') continue;
    countable++;
    if (row.status === 'computed' && row.nutrients) {
      computed++;
      total = addNutrients(total, row.nutrients);
    } else {
      unknown.push(row.name);
    }
  }
  const coverage = computed === 0 || countable === 0 ? 0 : Math.round((computed / countable) * 100) / 100;
  return { total, unknown, coverage };
}
