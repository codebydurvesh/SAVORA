/**
 * THE nutrition analysis pipeline - one pure function shared by the API routes, the recipe-card badges (lazy
 * client chunk) and the food-log entries, so every surface shows the same numbers for the same recipe.
 *
 *   text / recipe ingredients
 *     -> entries (FOUND parse: amount, unit, grams, food)
 *     -> computeNutritionDetailed (matched / estimated quantity / unknown, per item)
 *     -> optional validated AI estimates for the unknown lines
 *     -> totals, weight-weighted coverage, water-balance cooked weight, serving weight
 *     -> Nutri-Score (per 100 g of the finished dish), FDA-style label, macro split, warnings
 *
 * Nothing here touches the database, the network or React. O(n) in the number of ingredient lines.
 * (Imports the `@/lib/food` barrel, so client code must only reach this module lazily - see recipe-score.ts.)
 */
import {
  computeNutritionDetailed,
  macroCalorieShare,
  parseIngredientLine,
  parseRecipeIngredient,
  roundNutrients,
  scaleNutrients,
  ZERO_NUTRIENTS,
  addNutrients,
  type Nutrients,
  type ParsedIngredient,
} from '@/lib/food';
import { cookYield, FVL_OIL_RE, isListedWater, TUBER_RE } from '../data/cook-yield';
import type { AiEstimate, AnalysisItem, AnalysisMeta, CoverageInfo, NutritionAnalysis } from '../types';
import { isOptionalLine, splitIngredientText } from './ingredient-text';
import { buildLabel } from './label';
import { computeNutriScore } from './nutriscore';

export interface Entry {
  raw: string;
  parsed: ParsedIngredient;
  optional: boolean;
}

export interface RecipeLike {
  ingredients?: { name?: unknown; quantity?: unknown }[] | null;
  servings?: unknown;
  category?: unknown;
}

const FVL_CATEGORIES = new Set(['vegetable', 'fruit', 'legume', 'nut_seed']);
const UNKNOWN_WEIGHT_G = 25;
const NUTRI_MIN_GRAMS = 50;
const NUTRI_MIN_COVERAGE = 0.6;

export function normaliseServings(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 1;
}

/** Free text -> parsed entries. */
export function parseTextEntries(text: string): Entry[] {
  return splitIngredientText(text).map((line) => ({ raw: line, parsed: parseIngredientLine(line), optional: isOptionalLine(line) }));
}

/** Recipe.ingredients[{name, quantity}] -> parsed entries (re-parsed; stored grams / foodId are NOT trusted). */
export function parseRecipeEntries(ingredients: RecipeLike['ingredients']): Entry[] {
  const out: Entry[] = [];
  for (const i of Array.isArray(ingredients) ? ingredients : []) {
    if (!i || typeof i !== 'object') continue;
    const name = typeof i.name === 'string' ? i.name : '';
    const quantity = typeof i.quantity === 'string' ? i.quantity : i.quantity == null ? '' : String(i.quantity);
    if (!name.trim() && !quantity.trim()) continue;
    out.push({
      raw: `${quantity} ${name}`.trim(),
      parsed: parseRecipeIngredient(name, quantity),
      optional: isOptionalLine(`${quantity} ${name}`),
    });
    if (out.length >= 80) break;
  }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

interface BuildOptions {
  servings?: unknown;
  category?: unknown;
  /** validated AI estimates keyed by entry index (only used where the rules found no food) */
  ai?: Map<number, AiEstimate>;
  meta?: Partial<AnalysisMeta>;
}

export function buildAnalysis(entries: Entry[], opts: BuildOptions = {}): NutritionAnalysis {
  const servings = normaliseServings(opts.servings);
  const det = computeNutritionDetailed(entries.map((e) => e.parsed), { estimateMissing: true });
  const warnings: string[] = [];

  const items: AnalysisItem[] = [];
  let total: Nutrients = { ...ZERO_NUTRIENTS };
  let rawGrams = 0;
  let uptake = 0;
  let listedWater = 0;
  let fvlGrams = 0;
  const counts = { matched: 0, estimated: 0, ai: 0, unknown: 0 };
  let wSum = 0;
  let wcSum = 0;

  entries.forEach((entry, i) => {
    const p = entry.parsed;
    const d = det.items[i];
    const base = {
      raw: entry.raw,
      name: p.name || entry.raw,
      amount: p.amount,
      unit: p.unit,
    };
    const weightFactor = entry.optional ? 0.5 : 1;
    const ai = opts.ai?.get(i);

    if (d && d.food && d.nutrients && d.grams !== null && (d.status === 'computed' || d.status === 'estimated')) {
      const g = d.grams;
      const matched = d.status === 'computed';
      total = addNutrients(total, d.nutrients);
      rawGrams += g;
      counts[matched ? 'matched' : 'estimated']++;
      wSum += g * weightFactor;
      wcSum += g * weightFactor * (matched ? 1 : 0.5);

      const y = cookYield(base.name, d.food);
      uptake += (y - 1) * g;
      if (isListedWater(base.name, d.food)) listedWater += g;
      const label = `${base.name} ${d.food.name}`;
      if ((FVL_CATEGORIES.has(d.food.category) && !TUBER_RE.test(label)) || FVL_OIL_RE.test(label)) {
        fvlGrams += g * (d.food.category === 'legume' ? y : 1);
      }
      items.push({
        ...base,
        grams: r1(g),
        foodId: d.food.id,
        foodName: d.food.name,
        status: matched ? 'matched' : 'estimated_qty',
        confidence: matched ? 'high' : 'medium',
        nutrients: roundNutrients(d.nutrients, 1),
        note: matched ? undefined : `Quantity not clear - assumed about ${r1(g)} g`,
      });
      return;
    }

    if (d && d.status === 'negligible' && !d.food) {
      items.push({ ...base, grams: null, status: 'skipped', confidence: null, nutrients: null, note: 'Negligible amount - ignored' });
      return;
    }

    if (ai) {
      const n = scaleNutrients(ai.per100g, ai.grams / 100);
      total = addNutrients(total, n);
      rawGrams += ai.grams;
      counts.ai++;
      wSum += ai.grams * weightFactor;
      wcSum += ai.grams * weightFactor * 0.6;
      items.push({
        ...base,
        grams: r1(ai.grams),
        foodName: ai.name,
        status: 'ai',
        confidence: ai.confidence,
        nutrients: roundNutrients(n, 1),
        note: ai.note ?? 'Estimated by AI',
      });
      return;
    }

    counts.unknown++;
    const g = p.grams !== null && p.grams > 0 ? p.grams : null;
    wSum += (g ?? UNKNOWN_WEIGHT_G) * weightFactor;
    items.push({
      ...base,
      grams: g === null ? null : r1(g),
      foodId: p.food?.id,
      foodName: p.food?.name,
      status: 'unknown',
      confidence: null,
      nutrients: null,
      note: 'Not in our food database',
    });
  });

  const coverage: CoverageInfo = {
    score: wSum > 0 ? Math.min(1, Math.max(0, wcSum / wSum)) : 0,
    matched: counts.matched,
    estimated: counts.estimated,
    ai: counts.ai,
    unknown: counts.unknown,
  };
  const unknown = items.filter((x) => x.status === 'unknown').map((x) => x.name);

  const cookedGrams = rawGrams + Math.max(0, uptake - listedWater);
  const servingGrams = cookedGrams / servings;
  const perServingRaw = scaleNutrients(total, 1 / servings);
  const share = macroCalorieShare(perServingRaw);

  let nutriScore: NutritionAnalysis['nutriScore'] = null;
  if (cookedGrams >= NUTRI_MIN_GRAMS && coverage.score >= NUTRI_MIN_COVERAGE) {
    const per100 = scaleNutrients(total, 100 / cookedGrams);
    const fvlPct = (fvlGrams / cookedGrams) * 100;
    nutriScore = computeNutriScore(roundNutrients(per100, 2), fvlPct, opts.category === 'Beverage' ? 'beverage' : 'food');
  } else if (items.length > 0) {
    warnings.push(
      cookedGrams < NUTRI_MIN_GRAMS
        ? 'Nutri-Score needs at least 50 g of recognised ingredients.'
        : 'Nutri-Score hidden: too many ingredients are unknown to rate this dish reliably.'
    );
  }

  if (coverage.unknown > 0) warnings.push(`${coverage.unknown} ingredient${coverage.unknown === 1 ? '' : 's'} not recognised - values understate the real total.`);
  if (coverage.estimated > 0) warnings.push(`${coverage.estimated} quantit${coverage.estimated === 1 ? 'y was' : 'ies were'} unclear and estimated.`);
  if (items.length === 0) warnings.push('No ingredients found.');

  return {
    servings,
    items,
    total: roundNutrients(total, 1),
    perServing: roundNutrients(perServingRaw, 1),
    rawGrams: r1(rawGrams),
    cookedGrams: r1(cookedGrams),
    servingGrams: r1(servingGrams),
    coverage,
    unknown,
    nutriScore,
    label: buildLabel(perServingRaw, servingGrams, servings),
    macroPct: { protein: Math.round(share.protein * 100), carbs: Math.round(share.carbs * 100), fat: Math.round(share.fat * 100) },
    warnings,
    meta: { engine: 'rules', ...opts.meta },
  };
}

export function analyzeText(text: string, servings: unknown = 1, category?: unknown): NutritionAnalysis {
  return buildAnalysis(parseTextEntries(text), { servings, category });
}

export function analyzeRecipe(recipe: RecipeLike, opts: { servings?: unknown } = {}): NutritionAnalysis {
  return buildAnalysis(parseRecipeEntries(recipe.ingredients), {
    servings: opts.servings ?? recipe.servings,
    category: recipe.category,
  });
}
