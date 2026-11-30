/**
 * "Use It Up" recipe matcher: rank recipes by URGENCY-WEIGHTED rescue of expiring food plus quantity-aware coverage.
 * PURE (reads only the food catalogue). See docs/plans/03-pantry.md section 3.5.
 *
 *  1. index the pantry (non-expired items only)                         O(P log P)
 *  2. per recipe, per non-staple ingredient: hashed key lookup          O(m)
 *  3. score:  rescue mode (something is expiring)   100 * (0.45 R' + 0.35 C + 0.10 S + 0.10 K)
 *             coverage mode (nothing expiring)      100 * (0.70 C + 0.20 S + 0.10 K)          weights sum to 1
 *       C  weighted coverage     sum(w_i c_i) / sum(w_i)      c_i = min(1, stock / need); w_i 0.5..1 by share of the dish
 *       R' saturating rescue     min(1, 2.5 * sum(u_e f_e) / U) u_e urgency of the pantry entry, f_e share of it consumed
 *       S  sparse shopping       1 / (1 + missing)
 *       K  quickness             1 - min(1, minutes / 90)
 *  4. bounded min-heap of size K                                         O(N log K)
 * Total O(P log P + N*m) time, O(P + K) memory. Expired stock is never counted ("check / discard").
 */
import { getFoodById, normalizeName, parseRecipeIngredient } from '@/lib/food';
import { RESCUE_WINDOW_DAYS, STAPLE_FOOD_IDS, STAPLE_NAME_RE } from '../data/constants';
import { daysLeftOf, describeExpiry, tierOf, urgencyOf } from './freshness';
import { gramsOf, valueOf } from './quantity';
import type { BasketItem, MatchedIngredient, MissingIngredient, RecipeMatch, RescuedItem } from '../types';

export interface MatchItem {
  id: string;
  name: string;
  foodId?: string;
  category?: string;
  quantity: number;
  originalQuantity?: number;
  unit: string;
  unitGrams?: number | null;
  price?: number | null;
  expiresAt: Date;
}

export interface MatchRecipe {
  id: string;
  title: string;
  image?: string;
  category?: string;
  servings: number;
  prepTime: number;
  cookTime: number;
  ingredients: { name: string; quantity: string; foodId?: string; grams?: number }[];
  allergens?: string[];
  dietTags?: string[];
}

export interface MatchProfile {
  allergens: string[];
  dietType: string;
  dislikedIngredients: string[];
  /** Soft constraints (lactose, gluten ...): never filter a recipe, only passed to the AI Chef as "avoid if possible". */
  intolerances?: string[];
}

export interface MatchOptions {
  limit: number;
  maxMissing: number;
  assumeStaples: boolean;
  respectProfile: boolean;
  profile?: MatchProfile | null;
}

interface PantryLead {
  id: string;
  name: string;
  daysLeft: number;
  valueInr: number;
}

/** One stock item inside an entry; used for FIFO allocation when cooking. */
export interface Batch {
  id: string;
  name: string;
  daysLeft: number;
  quantity: number;
  unit: string;
  unitGrams?: number | null;
  /** null = weight unknown */
  grams: number | null;
}

interface PantryEntry {
  key: string;
  name: string;
  /** summed grams across batches, null when any batch has an unknown weight */
  grams: number | null;
  lead: PantryLead;
  urgency: number;
  nameTokens: Set<string>;
  batches: Batch[];
}

export interface PantryIndex {
  live: Map<string, PantryEntry>;
  expired: Map<string, PantryEntry>;
  tokens: Map<string, Set<string>>;
  /** sum of entry urgencies (U) */
  urgencyMass: number;
  basket: BasketItem[];
}

const STOP = new Set(['and', 'the', 'fresh', 'of', 'for', 'with', 'ripe', 'raw', 'whole']);
const tokensOf = (s: string): Set<string> =>
  new Set(
    normalizeName(s)
      .split(' ')
      .filter((t) => t.length >= 3 && !STOP.has(t))
  );

function addToIndex(map: Map<string, PantryEntry>, item: MatchItem, daysLeft: number): void {
  const food = item.foodId ? getFoodById(item.foodId) : null;
  const key = item.foodId ?? `n:${normalizeName(item.name)}`;
  const grams = gramsOf({ quantity: item.quantity, unit: item.unit, unitGrams: item.unitGrams });
  const valueInr = valueOf(item, food).valueInr;
  const lead: PantryLead = { id: item.id, name: item.name, daysLeft, valueInr };
  const batch: Batch = { id: item.id, name: item.name, daysLeft, quantity: item.quantity, unit: item.unit, unitGrams: item.unitGrams, grams };
  const urgency = urgencyOf(daysLeft, valueInr);
  const cur = map.get(key);
  if (!cur) {
    map.set(key, { key, name: item.name, grams, lead, urgency, nameTokens: tokensOf(item.name), batches: [batch] });
    return;
  }
  cur.batches.push(batch);
  cur.grams = cur.grams == null || grams == null ? null : cur.grams + grams;
  cur.urgency = Math.max(cur.urgency, urgency);
  if (daysLeft < cur.lead.daysLeft) cur.lead = lead;
}

/** Step 1: hash the pantry by foodId (or normalised name) and collect the at-risk basket. */
export function buildPantryIndex(items: MatchItem[], now: Date = new Date()): PantryIndex {
  const live = new Map<string, PantryEntry>();
  const expired = new Map<string, PantryEntry>();
  for (const it of items) {
    const dl = daysLeftOf(it.expiresAt, now);
    addToIndex(dl < 0 ? expired : live, it, dl);
  }
  const tokens = new Map<string, Set<string>>();
  for (const [key, e] of [...live.entries(), ...expired.entries()]) {
    for (const t of e.nameTokens) (tokens.get(t) ?? tokens.set(t, new Set()).get(t)!).add(key);
  }
  let urgencyMass = 0;
  const basket: BasketItem[] = [];
  for (const e of live.values()) {
    if (e.urgency > 0) {
      urgencyMass += e.urgency;
      basket.push({
        itemId: e.lead.id,
        name: e.name,
        daysLeft: e.lead.daysLeft,
        tier: tierOf(e.lead.daysLeft),
        urgency: e.urgency,
        valueInr: e.lead.valueInr,
      });
    }
  }
  basket.sort((a, b) => b.urgency - a.urgency || a.daysLeft - b.daysLeft);
  return { live, expired, tokens, urgencyMass, basket };
}

/** Resolve a recipe ingredient to a pantry entry: foodId, then normalised name, then name-token Jaccard >= 0.5. */
export function findEntry(
  map: Map<string, PantryEntry>,
  idx: PantryIndex,
  foodId: string | undefined,
  name: string,
  ingTokens: Set<string>
): PantryEntry | null {
  if (foodId && map.has(foodId)) return map.get(foodId)!;
  const byName = map.get(`n:${normalizeName(name)}`);
  if (byName) return byName;
  if (ingTokens.size === 0) return null;
  const cands = new Set<string>();
  for (const t of ingTokens) for (const k of idx.tokens.get(t) ?? []) if (map.has(k)) cands.add(k);
  let best: PantryEntry | null = null;
  let bestScore = 0;
  for (const k of cands) {
    const e = map.get(k)!;
    let shared = 0;
    for (const t of ingTokens) if (e.nameTokens.has(t)) shared++;
    const jac = shared / (ingTokens.size + e.nameTokens.size - shared);
    if (jac >= 0.5 && jac > bestScore) {
      best = e;
      bestScore = jac;
    }
  }
  return best;
}

/** Hard filters (allergens, diet, dislikes). Recipes whose diet cannot be verified are excluded for diet-restricted users. */
export function passesProfile(r: MatchRecipe, p: MatchProfile | null | undefined): boolean {
  if (!p) return true;
  if (p.allergens.length && (r.allergens ?? []).some((a) => p.allergens.includes(a))) return false;
  if (p.dietType && p.dietType !== 'none' && !(r.dietTags ?? []).includes(p.dietType)) return false;
  const dislikes = p.dislikedIngredients.map((d) => normalizeName(d)).filter(Boolean);
  if (dislikes.length) {
    for (const ing of r.ingredients) {
      const n = ` ${normalizeName(ing.name)} `;
      if (dislikes.some((d) => n.includes(` ${d} `))) return false;
    }
  }
  return true;
}

export interface ResolvedIngredient {
  name: string;
  foodId?: string;
  need: number | null;
  staple: boolean;
}

/** Recipe ingredients with a food id, gram need (scaled) and staple flag. */
export function resolveIngredients(recipe: MatchRecipe, servingsFactor = 1): ResolvedIngredient[] {
  return recipe.ingredients.map((raw) => {
    let foodId = raw.foodId;
    let need: number | null = raw.grams != null && raw.grams > 0 ? raw.grams : null;
    if (!foodId || need == null) {
      const p = parseRecipeIngredient(raw.name, raw.quantity);
      foodId = foodId ?? p.food?.id;
      need = need ?? (p.grams != null && p.grams > 0 ? p.grams : null);
    }
    const staple = (!!foodId && STAPLE_FOOD_IDS.has(foodId)) || STAPLE_NAME_RE.test(raw.name.trim());
    return { name: raw.name, foodId, need: need != null ? need * servingsFactor : null, staple };
  });
}

interface Scored {
  match: RecipeMatch;
  missingCount: number;
  minutes: number;
}

/** Steps 2 + 3 for one recipe. Returns null when it is filtered out (profile, no overlap, too many missing). */
export function matchRecipe(
  recipe: MatchRecipe,
  idx: PantryIndex,
  opts: Pick<MatchOptions, 'maxMissing' | 'assumeStaples' | 'respectProfile' | 'profile'>,
  servingsFactor = 1,
  /** show the match even when it would normally be filtered (single-recipe view) */
  force = false
): Scored | null {
  if (!force && opts.respectProfile && !passesProfile(recipe, opts.profile)) return null;

  const ings = resolveIngredients(recipe, servingsFactor);
  const real = opts.assumeStaples ? ings.filter((i) => !i.staple) : ings;
  const stapleCount = ings.length - real.length;
  if (real.length === 0) return null;

  const sumNeed = real.reduce((s, i) => s + (i.need ?? 0), 0);
  const matched: MatchedIngredient[] = [];
  const missing: MissingIngredient[] = [];
  const usedShare = new Map<string, number>();
  let num = 0;
  let den = 0;

  for (const ing of real) {
    const toks = tokensOf(ing.name);
    const entry = findEntry(idx.live, idx, ing.foodId, ing.name, toks);
    const w = ing.need && sumNeed > 0 ? 0.5 + 0.5 * Math.min(1, ing.need / (0.25 * sumNeed)) : 0.75;
    let c = 0;
    if (entry) c = ing.need != null && entry.grams != null ? Math.min(1, entry.grams / ing.need) : 1;
    num += w * c;
    den += w;
    if (entry && c >= 0.5) {
      matched.push({
        ingredient: ing.name,
        itemId: entry.lead.id,
        itemName: entry.name,
        daysLeft: entry.lead.daysLeft,
        tier: tierOf(entry.lead.daysLeft),
        needMore: c < 1,
      });
      const f = ing.need != null && entry.grams != null && entry.grams > 0 ? Math.min(1, ing.need / entry.grams) : 0.6;
      usedShare.set(entry.key, Math.max(usedShare.get(entry.key) ?? 0, f));
    } else if (entry) {
      missing.push({ ingredient: ing.name, reason: 'insufficient' });
    } else {
      const wasExpired = findEntry(idx.expired, idx, ing.foodId, ing.name, toks);
      missing.push({ ingredient: ing.name, reason: wasExpired ? 'expired' : 'absent' });
    }
  }
  if (!force && (matched.length === 0 || missing.length > opts.maxMissing)) return null;

  const C = den > 0 ? num / den : 0;
  let rescueSum = 0;
  const rescuedItems: RescuedItem[] = [];
  for (const [key, f] of usedShare) {
    const e = idx.live.get(key)!;
    if (e.urgency > 0) {
      rescueSum += e.urgency * f;
      if (e.lead.daysLeft <= RESCUE_WINDOW_DAYS && f >= 0.25) {
        rescuedItems.push({ itemId: e.lead.id, name: e.name, daysLeft: e.lead.daysLeft, tier: tierOf(e.lead.daysLeft) });
      }
    }
  }
  rescuedItems.sort((a, b) => a.daysLeft - b.daysLeft);
  const rescueMode = idx.urgencyMass > 0;
  const R = rescueMode ? Math.min(1, (2.5 * rescueSum) / idx.urgencyMass) : 0;
  const S = 1 / (1 + missing.length);
  const minutes = (recipe.prepTime || 0) + (recipe.cookTime || 0);
  const K = minutes > 0 ? 1 - Math.min(1, minutes / 90) : 0.5;
  const score = rescueMode ? 100 * (0.45 * R + 0.35 * C + 0.1 * S + 0.1 * K) : 100 * (0.7 * C + 0.2 * S + 0.1 * K);

  const reasons: string[] = [];
  if (rescuedItems.length) {
    reasons.push(`Rescues ${rescuedItems.map((r) => `${r.name} (${describeExpiry(r.daysLeft).toLowerCase()})`).join(', ')}`);
  }
  reasons.push(`You have ${matched.length} of ${real.length} ingredients`);
  if (missing.length) reasons.push(`Missing: ${missing.map((m) => m.ingredient).join(', ')}`);
  else reasons.push('Nothing to buy');

  return {
    missingCount: missing.length,
    minutes,
    match: {
      recipeId: recipe.id,
      title: recipe.title,
      image: recipe.image,
      category: recipe.category,
      cookTimeMin: minutes,
      servings: recipe.servings,
      score: Math.round(score * 10) / 10,
      scoreParts: { rescue: round3(R), coverage: round3(C), sparse: round3(S), quick: round3(K) },
      coveragePct: Math.round(C * 100),
      haveCount: matched.length,
      totalCount: real.length,
      stapleCount,
      matched,
      missing,
      rescuedItems,
      reasons,
    },
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Bounded min-heap that keeps the best K elements (root = worst kept). O(log K) per push. */
export class TopK<T> {
  private heap: T[] = [];
  /** `cmp(a, b) < 0` means a is better than b */
  constructor(private k: number, private cmp: (a: T, b: T) => number) {}
  push(x: T): void {
    const h = this.heap;
    if (h.length < this.k) {
      h.push(x);
      this.up(h.length - 1);
    } else if (h.length > 0 && this.cmp(x, h[0]) < 0) {
      h[0] = x;
      this.down(0);
    }
  }
  toSorted(): T[] {
    return [...this.heap].sort(this.cmp);
  }
  private worse(a: number, b: number): boolean {
    return this.cmp(this.heap[a], this.heap[b]) > 0;
  }
  private up(i: number): void {
    const h = this.heap;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.worse(i, p)) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }
  private down(i: number): void {
    const h = this.heap;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let w = i;
      if (l < h.length && this.worse(l, w)) w = l;
      if (r < h.length && this.worse(r, w)) w = r;
      if (w === i) break;
      [h[i], h[w]] = [h[w], h[i]];
      i = w;
    }
  }
}

const better = (a: Scored, b: Scored): number =>
  b.match.score - a.match.score ||
  a.missingCount - b.missingCount ||
  a.minutes - b.minutes ||
  a.match.title.localeCompare(b.match.title);

/** Rank recipes against a pantry. */
export function rankRecipes(
  items: MatchItem[],
  recipes: MatchRecipe[],
  opts: MatchOptions,
  now: Date = new Date()
): { recipes: RecipeMatch[]; basket: BasketItem[]; mode: 'rescue' | 'coverage'; scanned: number } {
  const idx = buildPantryIndex(items, now);
  const top = new TopK<Scored>(opts.limit, better);
  for (const r of recipes) {
    const s = matchRecipe(r, idx, opts);
    if (s) top.push(s);
  }
  return {
    recipes: top.toSorted().map((s) => s.match),
    basket: idx.basket,
    mode: idx.urgencyMass > 0 ? 'rescue' : 'coverage',
    scanned: recipes.length,
  };
}

