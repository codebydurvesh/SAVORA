import type { FoodCategory, FoodItem } from '@/lib/food/types';
import { looseStep } from '../data/packSizes';
import { packLabel } from './packs';
import { canonicalName } from './normalize';
import type { BaseUnit, Confidence, EngineEnv, PackPlan, StoreIngredientLite } from './types';
import { convertBase, round2 } from './units';

/**
 * Fuzzy matching of shopping-list items to the in-app store catalogue (`Ingredient`).
 *
 *  route 1 (synonym): the store item resolves to the same food-library id as the list item  -> score 0.95
 *  route 2 (fuzzy):   canonical-token gate + 0.5 Dice(bigrams) + 0.3 max(Jaccard, containment) + 0.1 category prior
 *    gate: A subset of B (or B of A)  |  same head noun AND a shared modifier  |  Dice >= 0.88 (typos)
 *    so "olive oil" never matches "sesame oil" and "greek yogurt" does match "yogurt".
 *  unit gate: the store unit must bridge to the item's base unit (via density / piece weight).
 *  bands: high >= 0.75, medium >= 0.60, low >= 0.45 (offered but never pre-selected)
 */
export interface StoreEntry {
  doc: StoreIngredientLite;
  food: FoodItem | null;
  tokens: string[];
}

export interface StoreUnitInfo {
  size: number;
  unit: BaseUnit;
  /** sold by weight / volume (price per kg or litre) rather than in fixed packs */
  loose: boolean;
}

export interface StoreCandidate {
  entry: StoreEntry;
  score: number;
  confidence: Confidence;
  /** store pack expressed in the ITEM's base unit */
  info: StoreUnitInfo;
}

export function buildStoreIndex(store: StoreIngredientLite[], env: EngineEnv): StoreEntry[] {
  return store.map((doc) => ({
    doc,
    food: env.findFood(doc.name),
    tokens: canonicalName(doc.name).split(' ').filter(Boolean),
  }));
}

/** Store unit strings seen in the catalogue: "kg", "500g", "250ml", "dozen", "piece", "bunch", "liter". */
export function parseStoreUnit(unit: string, food: FoodItem | null): StoreUnitInfo | null {
  const u = String(unit ?? '').trim().toLowerCase();
  const m = u.match(/^(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams?|ml|l|ltr|liters?|litres?)$/);
  if (m) {
    const n = parseFloat(m[1]);
    const t = m[2];
    if (t === 'kg') return { size: n * 1000, unit: 'g', loose: false };
    if (t.startsWith('g')) return { size: n, unit: 'g', loose: false };
    if (t === 'ml') return { size: n, unit: 'ml', loose: false };
    return { size: n * 1000, unit: 'ml', loose: false };
  }
  if (u === 'kg' || u === 'kilo') return { size: 1000, unit: 'g', loose: true };
  if (u === 'g' || u === 'gram' || u === 'grams') return { size: 1, unit: 'g', loose: true };
  if (u === 'liter' || u === 'litre' || u === 'l' || u === 'ltr') return { size: 1000, unit: 'ml', loose: true };
  if (u === 'ml') return { size: 1, unit: 'ml', loose: true };
  if (u === 'dozen') return { size: 12, unit: 'piece', loose: false };
  if (u === 'piece' || u === 'pc' || u === 'pcs' || u === 'each' || u === 'unit') return { size: 1, unit: 'piece', loose: true };
  if (u === 'bunch') return { size: food?.gramsPerUnit?.bunch ?? 100, unit: 'g', loose: false };
  return null;
}

function bigrams(s: string): string[] {
  const t = s.replace(/\s+/g, ' ');
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** Sorensen-Dice coefficient over character bigrams. */
export function dice(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.length || !B.length) return 0;
  const counts = new Map<string, number>();
  for (const x of A) counts.set(x, (counts.get(x) ?? 0) + 1);
  let hit = 0;
  for (const x of B) {
    const c = counts.get(x) ?? 0;
    if (c > 0) {
      hit += 1;
      counts.set(x, c - 1);
    }
  }
  return (2 * hit) / (A.length + B.length);
}

const STORE_CATEGORY: Record<FoodCategory, string> = {
  vegetable: 'Vegetables',
  fruit: 'Fruits',
  dairy: 'Dairy',
  egg: 'Dairy',
  meat: 'Meat',
  poultry: 'Meat',
  seafood: 'Seafood',
  grain: 'Grains',
  legume: 'Grains',
  bakery: 'Grains',
  spice_herb: 'Spices',
  nut_seed: 'Other',
  oil_fat: 'Other',
  sweetener: 'Other',
  condiment: 'Other',
  beverage: 'Other',
  other: 'Other',
};

export interface MatchSubject {
  name: string;
  foodId?: string;
  unit: BaseUnit;
}

const band = (score: number): Confidence | null => (score >= 0.75 ? 'high' : score >= 0.6 ? 'medium' : score >= 0.45 ? 'low' : null);

function fuzzyScore(subject: MatchSubject, food: FoodItem | null, entry: StoreEntry): number {
  const A = canonicalName(subject.name).split(' ').filter(Boolean);
  const B = entry.tokens;
  if (!A.length || !B.length) return 0;
  const inter = A.filter((t) => B.includes(t)).length;
  const subset = inter === A.length || inter === B.length;
  const headSame = A[A.length - 1] === B[B.length - 1];
  const sharedMod = A.slice(0, -1).some((t) => B.slice(0, -1).includes(t));
  const d = dice(A.join(' '), B.join(' '));
  if (!(subset || (headSame && sharedMod) || d >= 0.88)) return 0;
  const jacc = inter / (A.length + B.length - inter);
  const contain = inter / Math.min(A.length, B.length);
  const cat = food && entry.doc.category === STORE_CATEGORY[food.category] ? 1 : 0;
  let score = 0.5 * d + 0.3 * Math.max(jacc, contain) + 0.1 * cat;
  if (food && entry.food && food.id !== entry.food.id) score *= subset ? 0.9 : 0.6;
  return score;
}

/** The store product `entry` as a candidate for `subject` (unit bridged), or null when the unit cannot bridge. */
export function candidateFor(subject: MatchSubject, entry: StoreEntry, env: EngineEnv, score = 1, confidence: Confidence = 'high'): StoreCandidate | null {
  const food = subject.foodId ? env.getFoodById(subject.foodId) : null;
  const raw = parseStoreUnit(entry.doc.unit, entry.food ?? food);
  if (!raw) return null;
  const size = convertBase(raw.size, raw.unit, subject.unit, food ?? entry.food);
  if (size == null || size <= 0) return null;
  return { entry, score: round2(score), confidence, info: { size, unit: subject.unit, loose: raw.loose } };
}

/** Best store product for a list item, or null. Deterministic: ties go to the cheaper unit price, then the name. */
export function matchStoreItem(subject: MatchSubject, index: StoreEntry[], env: EngineEnv): StoreCandidate | null {
  const food = subject.foodId ? env.getFoodById(subject.foodId) : null;
  let best: StoreCandidate | null = null;
  for (const entry of index) {
    const score = subject.foodId && entry.food && entry.food.id === subject.foodId ? 0.95 : fuzzyScore(subject, food, entry);
    const confidence = band(score);
    if (!confidence) continue;
    const cand = candidateFor(subject, entry, env, score, confidence);
    if (!cand) continue;
    if (!best) best = cand;
    else if (cand.score > best.score) best = cand;
    else if (cand.score === best.score) {
      const pu = (c: StoreCandidate) => c.entry.doc.pricePerUnit / c.info.size;
      if (pu(cand) < pu(best) || (pu(cand) === pu(best) && cand.entry.doc.name < best.entry.doc.name)) best = cand;
    }
  }
  return best;
}

/** Pack plan + INR cost of buying `need` base units of this store product. */
export function storePurchase(need: number, cand: StoreCandidate): { pack: PackPlan; cost: number } {
  const { info, entry } = cand;
  const price = entry.doc.pricePerUnit;
  if (info.loose) {
    const step = looseStep(need, info.unit);
    const steps = Math.max(1, Math.ceil(need / step - 1e-9));
    const bought = round2(steps * step);
    return {
      pack: { label: packLabel([], info.unit, true, bought), size: step, count: steps, loose: true, bought, leftover: round2(Math.max(0, bought - need)) },
      cost: round2((bought / info.size) * price),
    };
  }
  const packs = Math.max(1, Math.ceil(need / info.size - 1e-9));
  const bought = round2(packs * info.size);
  return {
    pack: {
      label: packLabel([{ size: info.size, count: packs }], info.unit, false, bought),
      size: info.size,
      count: packs,
      loose: false,
      bought,
      leftover: round2(Math.max(0, bought - need)),
    },
    cost: round2(packs * price),
  };
}

/** Whole store units to put in the cart (the cart only holds integers), clamped to the store's stock. */
export function cartQuantity(need: number, cand: StoreCandidate): { qty: number; clamped: boolean } {
  const wanted = Math.max(1, Math.ceil(need / cand.info.size - 1e-9));
  const stock = cand.entry.doc.stock;
  if (Number.isFinite(stock) && stock > 0 && wanted > stock) return { qty: stock, clamped: true };
  return { qty: wanted, clamped: false };
}
