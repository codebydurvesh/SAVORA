/**
 * Recipe nutrition maths (owned by the nutrition feature since Phase C).
 *
 * Each ingredient with a KNOWN food and a KNOWN weight contributes `per100g * grams / 100`; everything is summed.
 * Ingredients that cannot be computed (food not in the catalogue, or no way to turn the quantity into grams)
 * are listed in `unknown` and lower `coverage`.
 *
 * `coverage` is a 0-1 FRACTION (not a percentage): computed lines / countable lines, rounded to 2 decimals.
 * A line is "countable" unless it is explicitly negligible ("salt to taste", "for garnish", "optional") - those
 * contribute nothing and neither help nor hurt coverage. Coverage is 0 when nothing could be computed.
 *
 * Exports (all kept stable):
 *  - `computeNutrition`           strict version used by `enrichRecipe` (persisted on every Recipe)
 *  - `computeNutritionBreakdown`  per-ingredient rows (strict)
 *  - `IngredientNutrition`        row type
 * Additive (nutrition feature):
 *  - `computeNutritionDetailed`   same maths + optional ESTIMATION of lines the strict version cannot weigh
 *                                 (a matched food with no usable quantity, "to taste" salt / spice), per-item
 *                                 status, raw weight and a weight-weighted coverage
 *  - `estimatePortionGrams`       the default-portion table behind the estimates
 *
 * Isomorphic: no Node APIs, no catalogue imports beyond the parse helpers FOUND already used.
 */
import { addNutrients, scaleNutrients, ZERO_NUTRIENTS } from './nutrients';
import { isVagueQuantity } from './parse';
import type { FoodCategory, FoodItem, Nutrients, ParsedIngredient } from './types';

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

// ------------------------------------------------------------------------------------------------
// Detailed / estimating version
// ------------------------------------------------------------------------------------------------

/** Typical edible portion (g) of one "serving-sized" use of a food, used ONLY when the quantity gave no weight. */
const PORTION_BY_CATEGORY: Record<FoodCategory, number> = {
  vegetable: 80,
  fruit: 100,
  dairy: 100,
  meat: 100,
  poultry: 100,
  seafood: 100,
  egg: 50,
  grain: 60,
  legume: 60,
  nut_seed: 15,
  spice_herb: 2,
  oil_fat: 10,
  sweetener: 10,
  condiment: 15,
  beverage: 200,
  bakery: 50,
  other: 50,
};

/**
 * Default weight for a line whose quantity could not be converted to grams.
 * "To taste" lines are tiny: salt 1.5 g, oil 5 g, anything else at most 3 g.
 */
export function estimatePortionGrams(food: FoodItem, opts: { toTaste?: boolean; amount?: number | null } = {}): number {
  const base = PORTION_BY_CATEGORY[food.category] ?? 50;
  if (opts.toTaste) {
    if (food.id === 'salt' || /\bsalt\b/i.test(food.name)) return 1.5;
    if (food.category === 'oil_fat') return 5;
    return Math.min(base, 3);
  }
  const count = typeof opts.amount === 'number' && opts.amount > 0 && opts.amount <= 50 ? opts.amount : 1;
  const per = food.gramsPerUnit?.piece ?? base;
  return Math.round(per * count * 10) / 10;
}

export type DetailedStatus = 'computed' | 'estimated' | 'unknown' | 'negligible';

export interface DetailedItem {
  name: string;
  status: DetailedStatus;
  grams: number | null;
  food: FoodItem | null;
  nutrients: Nutrients | null;
}

export interface DetailedNutrition {
  total: Nutrients;
  unknown: string[];
  /** same definition as `computeNutrition().coverage` (computed lines / countable lines) */
  coverage: number;
  /** weight-weighted 0-1 confidence: computed = 1, estimated = 0.5, unknown = 0 (unknown without a weight counts as 25 g) */
  weightedCoverage: number;
  items: DetailedItem[];
  /** sum of the weights of every computed / estimated item (g) */
  rawGrams: number;
  estimatedCount: number;
}

/** Weight assumed for an unknown line that has no weight of its own (only used inside the coverage weighting). */
const UNKNOWN_WEIGHT_G = 25;
const MAX_LINE_GRAMS = 5000;

/**
 * `computeNutrition` plus per-item detail. With `estimateMissing: true` (the default here) a matched food that has
 * no usable weight - or a vague "to taste" line - is given a default portion and flagged `estimated`; with
 * `estimateMissing: false` the classification matches the strict `computeNutrition`.
 */
export function computeNutritionDetailed(ings: ParsedIngredient[], opts: { estimateMissing?: boolean } = {}): DetailedNutrition {
  const estimate = opts.estimateMissing !== false;
  let total: Nutrients = { ...ZERO_NUTRIENTS };
  const unknown: string[] = [];
  const items: DetailedItem[] = [];
  let computed = 0;
  let countable = 0;
  let estimatedCount = 0;
  let rawGrams = 0;
  let wSum = 0;
  let wcSum = 0;

  for (const ing of Array.isArray(ings) ? ings : []) {
    if (!ing || typeof ing !== 'object') continue;
    const name = String(ing.name ?? ing.raw ?? '');
    const vague = ing.amount === null && isVagueQuantity(String(ing.raw ?? ''));
    const food = ing.food ?? null;
    const gramsOk =
      typeof ing.grams === 'number' &&
      Number.isFinite(ing.grams) &&
      (estimate ? ing.grams > 0 && ing.grams <= MAX_LINE_GRAMS : ing.grams >= 0);

    if (food && gramsOk && !vague) {
      const g = ing.grams as number;
      const n = scaleNutrients(food.per100g, g / 100);
      total = addNutrients(total, n);
      items.push({ name, status: 'computed', grams: g, food, nutrients: n });
      computed++;
      countable++;
      rawGrams += g;
      wSum += g;
      wcSum += g;
      continue;
    }

    if (estimate && food && (vague || !gramsOk)) {
      const g = estimatePortionGrams(food, { toTaste: vague, amount: ing.amount });
      const n = scaleNutrients(food.per100g, g / 100);
      total = addNutrients(total, n);
      items.push({ name, status: 'estimated', grams: g, food, nutrients: n });
      estimatedCount++;
      rawGrams += g;
      wSum += g;
      wcSum += g * 0.5;
      if (!vague) {
        countable++;
        unknown.push(name); // keeps `unknown` aligned with the strict version: "no weight" lines are still listed
      }
      continue;
    }

    if (vague) {
      items.push({ name, status: 'negligible', grams: null, food, nutrients: null });
      continue;
    }

    // unknown: no food, or a food with no way to weigh it (strict mode)
    items.push({ name, status: 'unknown', grams: typeof ing.grams === 'number' ? ing.grams : null, food, nutrients: null });
    countable++;
    unknown.push(name);
    const w = gramsOk ? (ing.grams as number) : UNKNOWN_WEIGHT_G;
    wSum += w;
  }

  const coverage = computed === 0 || countable === 0 ? 0 : Math.round((computed / countable) * 100) / 100;
  const weightedCoverage = wSum <= 0 ? 0 : Math.min(1, Math.max(0, wcSum / wSum));
  return { total, unknown, coverage, weightedCoverage, items, rawGrams, estimatedCount };
}
