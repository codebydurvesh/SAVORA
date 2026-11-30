/**
 * Diet compliance + classification.
 *
 * ## Definitions (Indian-market conventions, see ARCHITECTURE.md section 7b)
 *  - vegetarian   lacto-vegetarian: no meat, poultry, fish/seafood or EGG (dairy and honey are fine)
 *  - eggetarian   vegetarian + eggs
 *  - pescatarian  no meat or poultry (fish, eggs, dairy fine)
 *  - vegan        nothing animal-derived at all (meat, fish, egg, dairy, honey)
 *  - dairy_free / gluten_free   no milk-derived / no gluten-containing ingredient (via detectAllergens)
 *  - jain         vegetarian without root vegetables (onion, garlic, potato, carrot, ginger ...), mushrooms,
 *                 yeast, wine, honey
 *  - paleo        no grains, legumes, dairy, bakery, refined sugar or soy/peanut
 *  - keto / low_carb / high_protein   ENERGY-RATIO diets, computed from the recipe's own nutrition:
 *        keto          net carbs (carbs - fiber) <= 10 % of calories
 *        low_carb      net carbs <= 25 % of calories
 *        high_protein  protein >= 25 % of calories (and, when `servings` is given, >= 15 g protein per serving)
 *      `servings` only ever TIGHTENS these rules (keto: <= 30 g net carbs per serving; high_protein: >= 15 g protein
 *      per serving). The energy ratios decide: a serving count can remove a tag but never add one.
 *      They need weights; if fewer than 60 % of the ingredient lines could be weighed they fall back to a
 *      name-based heuristic (any carb-dense food such as rice/flour/sugar/potato breaks keto & low-carb; a
 *      protein source - meat, fish, egg, paneer, tofu, legumes - is needed for high-protein).
 *
 * ## Classification is upward-closed
 * `classifyDiets` returns every diet the recipe complies with, so a vegan recipe automatically also carries
 * vegetarian, eggetarian, pescatarian and dairy_free.
 *
 * Unknown ingredients (not in the catalogue, no animal keyword) are assumed plant-based and neutral - we only
 * flag what we can positively identify.
 */
import { detectAllergens } from './allergens';
import { computeNutrition } from './nutrition';
import { freeFromClaims, keywordFlagsFor, resolveIngredient, ROOT_VEG_RE } from './resolve';
import type { ResolvedIngredient } from './resolve';
import { DIET_IDS } from './types';
import type { DietId, ParsedIngredient } from './types';
import { macroCalorieShare } from './nutrients';

type Violation = { ingredient: string; reason: string };
export interface DietOptions {
  /** Number of servings the ingredient list makes (enables per-serving protein / carb sanity checks). */
  servings?: number;
}

const REFINED_SUGAR_IDS = new Set(['sugar', 'brown_sugar', 'icing_sugar']);
const NON_PALEO_CATEGORIES = new Set(['grain', 'legume', 'dairy', 'bakery']);

function resolveAll(ings: Array<string | ParsedIngredient>): ResolvedIngredient[] {
  const out: ResolvedIngredient[] = [];
  for (const i of Array.isArray(ings) ? ings : []) {
    try {
      const r = resolveIngredient(i);
      if (r) out.push(r);
    } catch {
      /* skip unparseable entries */
    }
  }
  return out;
}

function animalViolation(r: ResolvedIngredient, diet: DietId): string | null {
  const f = r.food;
  const kw = keywordFlagsFor(r);
  const claims = freeFromClaims(r.text);
  if (claims.vegan && !kw.meat && !kw.seafood && !f?.isMeat && !f?.isSeafood) return null; // "vegan cheese", "plant-based butter"
  const meat = f?.isMeat ? f.name : kw.meat;
  const seafood = f?.isSeafood ? f.name : kw.seafood;
  const egg = claims.eggs ? undefined : f?.isEgg ? f.name : kw.egg;
  const dairy = claims.milk ? undefined : f?.isDairy ? f.name : kw.dairy;
  const honey = f?.id === 'honey' ? 'honey' : kw.honey;
  const otherAnimal = f?.isAnimal && !meat && !seafood && !egg && !dairy && !honey;

  switch (diet) {
    case 'vegetarian':
      if (meat) return `contains meat (${meat})`;
      if (seafood) return `contains fish/seafood (${seafood})`;
      if (egg) return `contains egg (${egg})`;
      return null;
    case 'eggetarian':
      if (meat) return `contains meat (${meat})`;
      if (seafood) return `contains fish/seafood (${seafood})`;
      return null;
    case 'pescatarian':
      return meat ? `contains meat (${meat})` : null;
    case 'vegan':
      if (meat) return `contains meat (${meat})`;
      if (seafood) return `contains fish/seafood (${seafood})`;
      if (egg) return `contains egg (${egg})`;
      if (dairy) return `contains dairy (${dairy})`;
      if (honey) return 'contains honey';
      if (otherAnimal) return 'is animal-derived';
      return null;
    case 'jain':
      if (meat) return `contains meat (${meat})`;
      if (seafood) return `contains fish/seafood (${seafood})`;
      if (egg) return `contains egg (${egg})`;
      if (honey) return 'contains honey (avoided in Jain diets)';
      return null;
    default:
      return null;
  }
}

function jainViolation(r: ResolvedIngredient): string | null {
  const f = r.food;
  if (f?.isRootVegetable) return `${f.name} is a root vegetable / allium (not eaten in Jain diets)`;
  if (f && (f.id === 'mushroom' || f.id === 'yeast' || f.id === 'wine')) return `${f.name} is avoided in Jain diets`;
  if (!f) {
    const m = r.text.match(ROOT_VEG_RE);
    if (m) return `"${m[1].toLowerCase()}" is a root vegetable / allium (not eaten in Jain diets)`;
  }
  return null;
}

function paleoViolation(r: ResolvedIngredient): string | null {
  const f = r.food;
  if (!f) return null;
  if (NON_PALEO_CATEGORIES.has(f.category)) return `${f.name} is a ${f.category === 'bakery' ? 'bakery/grain product' : f.category} (not paleo)`;
  if (REFINED_SUGAR_IDS.has(f.id)) return 'refined sugar is not paleo';
  if (f.allergens.includes('soy') || f.allergens.includes('peanuts')) return `${f.name} contains soy/peanut (legume, not paleo)`;
  return null;
}

const netCarbs100 = (r: ResolvedIngredient): number => (r.food ? Math.max(0, r.food.per100g.carbs - r.food.per100g.fiber) : 0);

/** Name-based fallback when quantities are missing. */
function carbDense(r: ResolvedIngredient, threshold: number): boolean {
  return !!r.food && r.food.category !== 'spice_herb' && netCarbs100(r) >= threshold;
}

function energyDiet(
  resolved: ResolvedIngredient[],
  diet: 'keto' | 'low_carb' | 'high_protein',
  opts?: DietOptions
): { compliant: boolean; violations: Violation[] } {
  const parsed = resolved.map((r) => r.parsed);
  const nut = computeNutrition(parsed);
  const servings = opts?.servings && opts.servings > 0 ? opts.servings : null;
  const weighed = nut.coverage >= 0.6 && nut.total.calories > 20;

  if (weighed) {
    const share = macroCalorieShare(nut.total);
    const net = Math.max(0, nut.total.carbs - nut.total.fiber);
    const netShare = (net * 4) / nut.total.calories;
    if (diet === 'keto') {
      const tooHigh = netShare > 0.1 || (servings !== null && net / servings > 30);
      return tooHigh
        ? { compliant: false, violations: [{ ingredient: '(recipe)', reason: `net carbs are ${Math.round(netShare * 100)}% of calories (keto needs <= 10%)` }] }
        : { compliant: true, violations: [] };
    }
    if (diet === 'low_carb') {
      return netShare > 0.25
        ? { compliant: false, violations: [{ ingredient: '(recipe)', reason: `net carbs are ${Math.round(netShare * 100)}% of calories (low-carb needs <= 25%)` }] }
        : { compliant: true, violations: [] };
    }
    // Ratio decides; servings can only TIGHTEN (a 100 kcal snack at 25% protein is not 'high protein').
    const perServing = servings ? nut.total.protein / servings : null;
    const ok = share.protein >= 0.25 && (perServing === null || perServing >= 15);
    return ok
      ? { compliant: true, violations: [] }
      : { compliant: false, violations: [{ ingredient: '(recipe)', reason: `protein is only ${Math.round(share.protein * 100)}% of calories (high-protein needs >= 25%)` }] };
  }

  // name-based fallback
  if (diet === 'high_protein') {
    const has = resolved.some(
      (r) => r.food && (r.food.isMeat || r.food.isSeafood || r.food.isEgg || (r.food.per100g.protein >= 15 && r.food.category !== 'spice_herb'))
    );
    return has ? { compliant: true, violations: [] } : { compliant: false, violations: [{ ingredient: '(recipe)', reason: 'no protein-rich ingredient found' }] };
  }
  const threshold = diet === 'keto' ? 30 : 45;
  const bad = resolved.filter((r) => carbDense(r, threshold));
  return {
    compliant: bad.length === 0,
    violations: bad.map((r) => ({ ingredient: r.name, reason: `${r.food!.name} is carb-dense (${Math.round(netCarbs100(r))}g net carbs per 100g)` })),
  };
}

export function checkDiet(
  ings: Array<string | ParsedIngredient>,
  diet: DietId,
  opts?: DietOptions
): { compliant: boolean; violations: { ingredient: string; reason: string }[] } {
  const resolved = resolveAll(ings);
  if (!(DIET_IDS as readonly string[]).includes(diet)) return { compliant: true, violations: [] };

  if (diet === 'keto' || diet === 'low_carb' || diet === 'high_protein') {
    if (resolved.length === 0) return { compliant: false, violations: [{ ingredient: '(recipe)', reason: 'no ingredients to evaluate' }] };
    return energyDiet(resolved, diet, opts);
  }

  const violations: Violation[] = [];
  for (const r of resolved) {
    let reason: string | null = null;
    switch (diet) {
      case 'vegetarian':
      case 'eggetarian':
      case 'pescatarian':
      case 'vegan':
        reason = animalViolation(r, diet);
        break;
      case 'jain':
        reason = animalViolation(r, 'jain') ?? jainViolation(r);
        break;
      case 'paleo':
        reason = paleoViolation(r);
        break;
      case 'gluten_free':
        if (detectAllergens([r.parsed]).allergens.includes('gluten')) reason = 'contains gluten';
        break;
      case 'dairy_free':
        if (detectAllergens([r.parsed]).allergens.includes('milk')) reason = 'contains dairy';
        break;
      default:
        break;
    }
    if (reason) violations.push({ ingredient: r.name, reason });
  }
  return { compliant: violations.length === 0, violations };
}

/** Every diet the ingredient list complies with (upward-closed: vegan => vegetarian, eggetarian, pescatarian, dairy_free). */
export function classifyDiets(ings: Array<string | ParsedIngredient>, opts?: DietOptions): DietId[] {
  const resolved = resolveAll(ings);
  if (resolved.length === 0) return [];
  const parsed = resolved.map((r) => r.parsed);
  return DIET_IDS.filter((d) => checkDiet(parsed, d, opts).compliant);
}
