/**
 * Recipe pool: DB document -> PlannerRecipe, hard-constraint filters, typed-array compilation, pantry batches.
 * Pure (no mongoose): the service loads documents, this file turns them into the optimiser's world.
 */
import { findFood, getFoodById, priceGrams, type AllergenId, type DietId, type FoodItem } from '@/lib/food';
import { STAPLE_CATEGORIES, SLOT_ORDER, type PlannerDiet, type Slot } from './config';
import type { Constraints, PlannerLine, PlannerRecipe } from '../types';

// ---------------------------------------------------------------------------------------------------------
// Recipe document -> PlannerRecipe
// ---------------------------------------------------------------------------------------------------------

export interface LeanRecipe {
  _id: unknown;
  title: string;
  image?: { url?: string } | null;
  category?: string;
  cuisine?: string;
  prepTime?: number;
  cookTime?: number;
  difficulty?: string;
  servings?: number;
  dietType?: string;
  dietTags?: string[];
  allergens?: string[];
  nutrition?: { perServing?: Partial<PlannerRecipe['perServing']>; coverage?: number } | null;
  estimatedCost?: { perServing?: number } | null;
  ingredients?: { name: string; foodId?: string; grams?: number }[];
}

const ZERO = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
export const MIN_COVERAGE = 0.6;

/**
 * `strict` (optimiser pool): the recipe must be enriched (nutrition coverage >= 0.6 and a price). Non-strict is used
 * for recipes the user picked by hand (add-meal): missing data is tolerated and flagged by the analysis.
 */
export function toPlannerRecipe(doc: LeanRecipe, strict = true): PlannerRecipe | null {
  const ps = doc.nutrition?.perServing;
  const coverage = Number(doc.nutrition?.coverage ?? 0);
  const grossPS = Number(doc.estimatedCost?.perServing ?? 0);
  if (strict && (!ps || coverage < MIN_COVERAGE || !(grossPS > 0) || !(Number(ps.calories) > 0))) return null;

  const servings = Number(doc.servings) > 0 ? Number(doc.servings) : 1;
  const lines: PlannerLine[] = [];
  let bestProtein = 0;
  let proteinFood: string | undefined;
  for (const ing of doc.ingredients ?? []) {
    if (!(typeof ing.grams === 'number' && ing.grams > 0)) continue;
    const food: FoodItem | null = (ing.foodId ? getFoodById(ing.foodId) : null) ?? findFood(ing.name);
    const priced = priceGrams(food, 100, ing.name);
    const category = food?.category ?? priced.category;
    const gramsPS = ing.grams / servings;
    const staple = STAPLE_CATEGORIES.has(category) || (food?.id ?? '') === 'salt';
    const foodId = food?.id ?? `~${ing.name.trim().toLowerCase()}`;
    lines.push({ foodId, name: ing.name, grams: gramsPS, pricePerG: priced.pricePer100g / 100, category, staple });
    if (food && !staple) {
      const protein = (food.per100g.protein * gramsPS) / 100;
      if (protein > bestProtein) {
        bestProtein = protein;
        proteinFood = food.id;
      }
    }
  }
  const perServing = { ...ZERO, ...(ps ?? {}) };
  const minutes = Math.max(0, Number(doc.prepTime) || 0) + Math.max(0, Number(doc.cookTime) || 0);
  return {
    id: String(doc._id),
    title: doc.title,
    image: doc.image?.url,
    category: doc.category ?? 'Lunch',
    cuisine: (doc.cuisine ?? '').trim(),
    minutes,
    difficulty: doc.difficulty ?? 'Medium',
    servings,
    perServing,
    grossPS: grossPS > 0 ? grossPS : lines.reduce((s, l) => s + l.grams * l.pricePerG, 0),
    lines,
    allergens: (doc.allergens ?? []) as AllergenId[],
    dietTags: (doc.dietTags ?? []) as DietId[],
    legacyDiet: doc.dietType ?? 'Balanced',
    ingredientNames: (doc.ingredients ?? []).map((i) => i.name),
    proteinFood,
    coverage,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Hard constraints
// ---------------------------------------------------------------------------------------------------------

export interface EligibilityCtx {
  diet: PlannerDiet;
  profileDiet: DietId | 'none';
  allergens: Set<string>;
  dislikeRes: RegExp[];
  maxMinutes?: number;
  beginner: boolean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeEligibility(diet: PlannerDiet, c: Constraints, skill?: string): EligibilityCtx {
  return {
    diet,
    profileDiet: c.dietType,
    allergens: new Set(c.allergens),
    dislikeRes: c.dislikes
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => new RegExp(`(^|[^a-z])${escapeRe(d.toLowerCase())}s?($|[^a-z])`, 'i')),
    maxMinutes: c.maxCookMinutes,
    beginner: skill === 'beginner',
  };
}

/** How well a recipe fits a slot: 1 = natural, <1 = acceptable stretch, 0 = never. */
export function slotAffinity(r: PlannerRecipe, slot: Slot): number {
  const kcal = r.perServing.calories;
  switch (slot) {
    case 'breakfast':
      return r.category === 'Breakfast' ? 1 : r.category === 'Beverage' ? 0.5 : r.category === 'Snack' && kcal <= 350 ? 0.4 : 0;
    case 'lunch':
      return r.category === 'Lunch' ? 1 : r.category === 'Dinner' ? 0.8 : 0;
    case 'dinner':
      return r.category === 'Dinner' ? 1 : r.category === 'Lunch' ? 0.8 : 0;
    case 'snack':
      return r.category === 'Snack' ? 1 : r.category === 'Beverage' ? 0.7 : r.category === 'Dessert' ? 0.6 : r.category === 'Breakfast' && kcal <= 250 ? 0.3 : 0;
  }
}

/** Diet / allergen / dislike / skill / cook-time rules independent of the slot. */
export function passesConstraints(r: PlannerRecipe, ec: EligibilityCtx): boolean {
  for (const a of r.allergens) if (ec.allergens.has(a)) return false;
  if (ec.profileDiet !== 'none' && !r.dietTags.includes(ec.profileDiet)) return false;
  if (ec.diet === 'Vegan' && !r.dietTags.includes('vegan')) return false;
  if (ec.diet === 'Keto' && !r.dietTags.includes('keto') && r.legacyDiet !== 'Keto') return false;
  if (ec.beginner && r.difficulty === 'Hard') return false;
  if (ec.maxMinutes && r.minutes > ec.maxMinutes) return false;
  if (ec.dislikeRes.length) {
    const hay = [r.title, ...r.ingredientNames];
    for (const re of ec.dislikeRes) for (const h of hay) if (re.test(h)) return false;
  }
  return true;
}

/** Affinity if the recipe is allowed in the slot at all (constraints + category), else 0. */
export function eligibility(r: PlannerRecipe, slot: Slot, ec: EligibilityCtx): number {
  const a = slotAffinity(r, slot);
  return a > 0 && passesConstraints(r, ec) ? a : 0;
}

// ---------------------------------------------------------------------------------------------------------
// Pantry
// ---------------------------------------------------------------------------------------------------------

export interface PantryRow {
  name: string;
  foodId?: string;
  quantity: number;
  unit?: string;
  unitGrams?: number;
  expiresAt?: Date | string | null;
  status?: string;
}

export interface PantryBatch {
  foodId: string;
  name: string;
  grams: number;
  /** usable on plan days with dayIndex <= expiryDay (relative to weekStart; 99 = no expiry known) */
  expiryDay: number;
  /** 3 = expires within 3 days, 2 = within 7, 1 = later */
  urgency: number;
}

const DAY_MS = 86_400_000;

/** Stock in grams per the pantry unit contract (C06). Null when it cannot be determined (e.g. a bare `pack`). */
export function pantryGrams(row: PantryRow, food: FoodItem | null): number | null {
  const q = Number(row.quantity);
  if (!(q > 0)) return null;
  if (typeof row.unitGrams === 'number' && row.unitGrams > 0) return q * row.unitGrams;
  const unit = (row.unit ?? 'g').toLowerCase();
  if (unit === 'g' || unit === 'gram' || unit === 'grams') return q;
  if (unit === 'kg') return q * 1000;
  if (unit === 'ml') return q * (food?.densityGPerMl ?? 1);
  if (unit === 'l') return q * 1000 * (food?.densityGPerMl ?? 1);
  if (unit === 'piece' || unit === 'bunch') {
    const per = food?.gramsPerUnit?.[unit as 'piece' | 'bunch'];
    return per ? q * per : null;
  }
  return null;
}

/** Active, unexpired pantry rows -> FEFO batches (sorted by food, then expiry). */
export function buildBatches(rows: PantryRow[], weekStartMs: number, nowMs = Date.now()): PantryBatch[] {
  const out: PantryBatch[] = [];
  const todayIdx = Math.max(0, Math.floor((nowMs - weekStartMs) / DAY_MS));
  for (const row of rows) {
    if (row.status && row.status !== 'active') continue;
    const food = (row.foodId ? getFoodById(row.foodId) : null) ?? findFood(row.name);
    if (!food) continue; // not a known food: no recipe line can reference it
    const exp = row.expiresAt ? new Date(row.expiresAt).getTime() : NaN;
    if (Number.isFinite(exp) && exp <= nowMs) continue; // expired stock never counts
    const grams = pantryGrams(row, food);
    if (!grams) continue;
    const expiryDay = Number.isFinite(exp) ? Math.floor((exp - weekStartMs) / DAY_MS) : 99;
    if (expiryDay < 0) continue;
    const left = expiryDay - todayIdx;
    out.push({ foodId: food.id, name: food.name, grams, expiryDay: Math.min(expiryDay, 99), urgency: left <= 3 ? 3 : left <= 7 ? 2 : 1 });
  }
  return out.sort((a, b) => (a.foodId < b.foodId ? -1 : a.foodId > b.foodId ? 1 : a.expiryDay - b.expiryDay));
}

// ---------------------------------------------------------------------------------------------------------
// Compilation to typed arrays (the optimiser hot loop reads only these)
// ---------------------------------------------------------------------------------------------------------

export interface Compiled {
  R: number;
  F: number;
  recipes: PlannerRecipe[];
  index: Map<string, number>;
  lineStart: Int32Array;
  lineFood: Int32Array;
  lineGrams: Float64Array;
  linePrice: Float64Array;
  lineStaple: Uint8Array;
  kcal: Float64Array;
  protein: Float64Array;
  carbs: Float64Array;
  fat: Float64Array;
  fiber: Float64Array;
  sodium: Float64Array;
  sugar: Float64Array;
  gross: Float64Array;
  cuisine: Int16Array;
  proteinFood: Int16Array;
  foodIds: string[];
  B: number;
  bStart: Int32Array;
  bGrams: Float64Array;
  bExpiry: Int16Array;
  bUrgency: Float64Array;
  bName: string[];
  urgencySum: number;
}

export function compile(recipes: PlannerRecipe[], batches: PantryBatch[] = []): Compiled {
  const R = recipes.length;
  const foodIndex = new Map<string, number>();
  const foodIds: string[] = [];
  const fid = (id: string) => {
    let i = foodIndex.get(id);
    if (i === undefined) {
      i = foodIds.length;
      foodIndex.set(id, i);
      foodIds.push(id);
    }
    return i;
  };
  let L = 0;
  for (const r of recipes) L += r.lines.length;

  const lineStart = new Int32Array(R + 1);
  const lineFood = new Int32Array(L);
  const lineGrams = new Float64Array(L);
  const linePrice = new Float64Array(L);
  const lineStaple = new Uint8Array(L);
  const nutr = (k: keyof PlannerRecipe['perServing']) => new Float64Array(recipes.map((r) => Number(r.perServing[k]) || 0));
  const cuisineIds = new Map<string, number>();
  const cuisine = new Int16Array(R);
  const proteinFood = new Int16Array(R);
  const index = new Map<string, number>();

  let l = 0;
  recipes.forEach((r, i) => {
    index.set(r.id, i);
    lineStart[i] = l;
    for (const line of r.lines) {
      lineFood[l] = fid(line.foodId);
      lineGrams[l] = line.grams;
      linePrice[l] = line.pricePerG;
      lineStaple[l] = line.staple ? 1 : 0;
      l++;
    }
    const cu = r.cuisine.toLowerCase();
    if (!cu) cuisine[i] = -1;
    else {
      if (!cuisineIds.has(cu)) cuisineIds.set(cu, cuisineIds.size);
      cuisine[i] = cuisineIds.get(cu) as number;
    }
    proteinFood[i] = r.proteinFood ? fid(r.proteinFood) : -1;
  });
  lineStart[R] = l;

  // pantry batches only matter for foods some recipe uses
  const used = batches.filter((b) => foodIndex.has(b.foodId));
  const F = foodIds.length;
  const sorted = [...used].sort((a, b) => (foodIndex.get(a.foodId) as number) - (foodIndex.get(b.foodId) as number) || a.expiryDay - b.expiryDay);
  const bStart = new Int32Array(F + 1);
  for (const b of sorted) bStart[(foodIndex.get(b.foodId) as number) + 1]++;
  for (let f = 0; f < F; f++) bStart[f + 1] += bStart[f];

  return {
    R,
    F,
    recipes,
    index,
    lineStart,
    lineFood,
    lineGrams,
    linePrice,
    lineStaple,
    kcal: nutr('calories'),
    protein: nutr('protein'),
    carbs: nutr('carbs'),
    fat: nutr('fat'),
    fiber: nutr('fiber'),
    sodium: nutr('sodium'),
    sugar: nutr('sugar'),
    gross: new Float64Array(recipes.map((r) => r.grossPS)),
    cuisine,
    proteinFood,
    foodIds,
    B: sorted.length,
    bStart,
    bGrams: new Float64Array(sorted.map((b) => b.grams)),
    bExpiry: new Int16Array(sorted.map((b) => b.expiryDay)),
    bUrgency: new Float64Array(sorted.map((b) => b.urgency)),
    bName: sorted.map((b) => b.name),
    urgencySum: sorted.reduce((s, b) => s + b.urgency, 0),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Candidate lists
// ---------------------------------------------------------------------------------------------------------

export interface Candidates {
  /** top-K recipe indices per slot, best standalone fit first (index = SLOT_ORDER position) */
  bySlot: Int32Array[];
  /** affinity per slot x recipe (0 = ineligible) */
  aff: Float64Array[];
  /** how many recipes are eligible per slot (before the top-K cut) */
  eligibleCount: number[];
}

/**
 * Eligible recipes per slot, ranked by a cheap standalone score (calorie fit + price per serving) and cut to the
 * top `k`. Recipes in `forced` (locked meals) are appended to nothing: they are fixed variables, not candidates.
 */
export function buildCandidates(
  c: Compiled,
  ec: EligibilityCtx,
  opts: { slotKcal: Record<Slot, number>; mealBudget: number; household: number; k?: number }
): Candidates {
  const k = opts.k ?? 60;
  const aff: Float64Array[] = [];
  const bySlot: Int32Array[] = [];
  const eligibleCount: number[] = [];
  for (const slot of SLOT_ORDER) {
    const a = new Float64Array(c.R);
    const list: { r: number; score: number }[] = [];
    const target = Math.max(1, opts.slotKcal[slot]);
    for (let r = 0; r < c.R; r++) {
      const v = eligibility(c.recipes[r], slot, ec);
      a[r] = v;
      if (v > 0) {
        const fit = Math.abs(c.kcal[r] - target) / target;
        const price = (c.gross[r] * opts.household) / Math.max(1, opts.mealBudget);
        list.push({ r, score: fit + 0.5 * price + (1 - v) * 0.5 });
      }
    }
    list.sort((x, y) => x.score - y.score || x.r - y.r);
    eligibleCount.push(list.length);
    bySlot.push(Int32Array.from(list.slice(0, k).map((x) => x.r)));
    aff.push(a);
  }
  return { bySlot, aff, eligibleCount };
}
