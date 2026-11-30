/**
 * Dietary constraints from the user's profile (pure, memoised per recipe).
 *   HARD (recipe is dropped): profile.allergens, profile.dietType, profile.dislikedIngredients
 *   SOFT (score x 0.6 + caution chip, never dropped): profile.intolerances
 * Allergens are never relaxed by any code path.
 */
import { checkDiet, detectAllergens, normalizeName } from '@/lib/food';
import { DIET_IDS, type DietId } from '@/lib/food/types';
import type { RecipeFeatures, RecipeLite } from './features';
import { containsPhrase } from './text';

export interface ProfileLite {
  dietType?: string;
  allergens?: string[];
  intolerances?: string[];
  dislikedIngredients?: string[];
  cuisinePreferences?: string[];
}

export interface Constraints {
  diet: DietId | 'none';
  allergens: string[];
  /** normalised phrases */
  disliked: string[];
  /** lower-cased free text ("lactose", "gluten") */
  intolerances: string[];
  /** true when at least one HARD constraint is active */
  active: boolean;
}

export type DropReason = 'allergen' | 'diet' | 'disliked';

interface RecipeSafety {
  allergens: Set<string>;
  diets: Map<string, boolean>;
}
/** recipe id -> memoised live allergen / diet evaluation (kept inside the model cache). */
export type SafetyCache = Map<string, RecipeSafety>;

export const SOFT_PENALTY = 0.6;

export function constraintsFromProfile(profile?: ProfileLite | null): Constraints {
  const diet = (DIET_IDS as readonly string[]).includes(profile?.dietType ?? '') ? (profile!.dietType as DietId) : 'none';
  const allergens = (profile?.allergens ?? []).map((a) => String(a));
  const disliked = (profile?.dislikedIngredients ?? []).map((d) => normalizeName(String(d))).filter(Boolean);
  const intolerances = (profile?.intolerances ?? []).map((t) => String(t).toLowerCase().trim()).filter(Boolean);
  return { diet, allergens, disliked, intolerances, active: diet !== 'none' || allergens.length > 0 || disliked.length > 0 };
}

function safetyOf(r: RecipeLite, cache: SafetyCache): RecipeSafety {
  let s = cache.get(r.id);
  if (!s) {
    const names = r.ingredients.map((i) => i.name);
    const live = detectAllergens(names).allergens as string[];
    // union with the stored tags: the stricter of the two engines wins
    s = { allergens: new Set([...live, ...(r.allergens ?? [])]), diets: new Map() };
    cache.set(r.id, s);
  }
  return s;
}

function dietOk(r: RecipeLite, diet: DietId, s: RecipeSafety): boolean {
  let ok = s.diets.get(diet);
  if (ok === undefined) {
    ok = checkDiet(r.ingredients.map((i) => i.name), diet, { servings: r.servings }).compliant;
    s.diets.set(diet, ok);
  }
  return ok;
}

/** Memoised live diet check of one recipe (used for the extra diet a mood query asks for). */
export function dietCompliant(r: RecipeLite, diet: DietId, cache: SafetyCache): boolean {
  return dietOk(r, diet, safetyOf(r, cache));
}

export function evaluateRecipe(
  r: RecipeLite,
  feats: RecipeFeatures,
  c: Constraints,
  cache: SafetyCache
): { drop: DropReason | null; cautions: string[] } {
  const s = safetyOf(r, cache);
  for (const a of c.allergens) if (s.allergens.has(a)) return { drop: 'allergen', cautions: [] };
  if (c.diet !== 'none' && !dietOk(r, c.diet, s)) return { drop: 'diet', cautions: [] };
  if (c.disliked.length > 0) {
    const title = normalizeName(r.title);
    for (const d of c.disliked) {
      if (containsPhrase(title, d) || feats.ingredients.some((i) => containsPhrase(i.norm, d))) {
        return { drop: 'disliked', cautions: [] };
      }
    }
  }
  const cautions: string[] = [];
  for (const t of c.intolerances) {
    if (/lactose|dairy|milk/.test(t)) {
      if (s.allergens.has('milk') && !cautions.includes('contains dairy')) cautions.push('contains dairy');
    } else if (/gluten|wheat/.test(t)) {
      if (s.allergens.has('gluten') && !cautions.includes('contains gluten')) cautions.push('contains gluten');
    } else {
      const phrase = normalizeName(t);
      if (phrase && feats.ingredients.some((i) => containsPhrase(i.norm, phrase))) cautions.push(`contains ${t}`);
    }
  }
  return { drop: null, cautions };
}

/** Checks one candidate ingredient list (used to verify AI Chef output). */
export function checkIngredientNames(
  names: string[],
  c: Constraints,
  servings = 2
): { ok: boolean; reason?: DropReason; detail?: string } {
  const found = detectAllergens(names).allergens as string[];
  const hit = c.allergens.find((a) => found.includes(a));
  if (hit) return { ok: false, reason: 'allergen', detail: hit };
  if (c.diet !== 'none') {
    const res = checkDiet(names, c.diet, { servings });
    if (!res.compliant) return { ok: false, reason: 'diet', detail: res.violations[0]?.ingredient ?? c.diet };
  }
  const norms = names.map((n) => normalizeName(n));
  for (const d of c.disliked) {
    if (norms.some((n) => containsPhrase(n, d))) return { ok: false, reason: 'disliked', detail: d };
  }
  return { ok: true };
}
