/**
 * Pantry feature types (shared by server and browser). CLIENT-SAFE: type-only imports.
 *
 * ## PantryItem contract for other features (F1, F5, F7) - READ THIS BEFORE TOUCHING THE COLLECTION
 *
 * ### Units
 * `PantryItem.unit` is always one of `g | ml | piece | bunch | pack`.
 *   kg -> g (x1000) | l -> ml (x1000) | dozen -> piece x12 | cup/tbsp/tsp -> g (or ml for liquids) when the food is known
 *   bunch -> bunch | packet/jar/bottle/can/loaf/box -> pack
 *
 * ### Stock in grams
 *   grams = quantity * unitGrams                      when `unitGrams` is defined
 *   else  g -> quantity | ml -> quantity * (food.densityGPerMl ?? 1) | piece/bunch -> quantity * food.gramsPerUnit[unit]
 *   `pack` without `unitGrams` -> amount unknown: compare only the same `unit` + `foodId`, otherwise "owned, amount unknown".
 * Always match on `foodId` first (set whenever `findFood(name)` matched), then on the normalised name.
 * Items whose `expiresAt <= now` never count as available stock.
 *
 * ### Dates
 * `expiresAt` is the END of an IST calendar day: 23:59:59.999 IST = 18:29:59.999Z. The UTC calendar day of `expiresAt`
 * therefore equals the IST day it expires on (F5 derives `expiryDay` from it). Days left = IST day difference
 * (`floor((t + 330min) / 86400000)`).
 *
 * ### Value / price
 * `price` = TOTAL rupees paid for `originalQuantity`; the value of q units is `price * q / originalQuantity`.
 *
 * ### Statuses
 * `active | consumed | wasted | donated`. There is no `expired` status: an expired but unresolved item stays `active`
 * and is shown with tier `expired`.
 */
import type { Loc, PantryUnit, Tier, WasteReason } from './data/constants';

export type { Loc, PantryUnit, Tier, WasteReason };
export type PantryStatus = 'active' | 'consumed' | 'wasted' | 'donated';
export type Outcome = 'consumed' | 'wasted' | 'donated';
export type Confidence = 'high' | 'medium' | 'low';
export type Basis = 'food' | 'category' | 'default' | 'cooked';

export interface PredictionInfo {
  confidence: Confidence;
  basis: Basis;
  baseDays: number;
}

export interface ImpactSnapshot {
  grams: number;
  valueInr: number;
  co2Kg: number;
  daysLeftAtResolve: number;
  rescued: boolean;
  estimated: boolean;
}

/** `GET /api/pantry` item: the stored document plus computed fields. */
export interface PantryItemDTO {
  _id: string;
  user: string;
  name: string;
  foodId?: string;
  quantity: number;
  originalQuantity: number;
  unit: PantryUnit;
  unitGrams?: number;
  category: string;
  location: Loc;
  purchasedAt: string;
  expiresAt: string;
  opened: boolean;
  openedAt?: string;
  cooked: boolean;
  status: PantryStatus;
  price?: number;
  notes?: string;
  shelfLifeDays?: number;
  expirySource: 'predicted' | 'manual';
  prediction?: PredictionInfo;
  source: string;
  consumedAt?: string;
  wastedAt?: string;
  wasteReason?: string;
  resolvedAt?: string;
  impact?: ImpactSnapshot;
  createdAt?: string;
  updatedAt?: string;
  // computed
  daysLeft: number;
  freshness: number;
  tier: Tier;
  qtyLabel: string;
  grams: number | null;
  valueInr: number;
  storageTip?: string;
}

export interface Prediction {
  foodId?: string;
  name: string;
  category: string;
  location: Loc;
  expiresAt: string;
  shelfLifeDays: number;
  confidence: Confidence;
  basis: Basis;
  baseDays: number;
  storageTip?: string;
}

export interface ParsedRow {
  /** client-side key */
  key: string;
  raw: string;
  name: string;
  foodId?: string;
  category: string;
  quantity: number;
  unit: PantryUnit;
  unitGrams?: number;
  location: Loc;
  opened: boolean;
  cooked: boolean;
  price?: number;
  expiresAt: string;
  shelfLifeDays: number;
  expirySource: 'predicted' | 'manual';
  prediction: PredictionInfo;
  confidence: Confidence;
  via: 'rules' | 'ai';
  warnings: string[];
}

export interface ParseResult {
  rows: ParsedRow[];
  unparsed: string[];
  meta: { engine: 'rules' | 'ai'; aiRows?: number; model?: string; cached?: boolean; fallbackReason?: 'ai_rate_limited' | 'ai_unavailable' | 'ai_blocked' };
}

export interface RescuedItem {
  itemId: string;
  name: string;
  daysLeft: number;
  tier: Tier;
}

export interface MatchedIngredient {
  ingredient: string;
  itemId?: string;
  itemName?: string;
  daysLeft?: number;
  tier?: Tier;
  /** pantry has less than the recipe needs (0.5 <= coverage < 1) */
  needMore: boolean;
}

export interface MissingIngredient {
  ingredient: string;
  reason: 'absent' | 'expired' | 'insufficient';
}

export interface RecipeMatch {
  recipeId: string;
  title: string;
  image?: string;
  category?: string;
  cookTimeMin: number;
  servings: number;
  score: number;
  scoreParts: { rescue: number; coverage: number; sparse: number; quick: number };
  coveragePct: number;
  haveCount: number;
  totalCount: number;
  stapleCount: number;
  matched: MatchedIngredient[];
  missing: MissingIngredient[];
  rescuedItems: RescuedItem[];
  reasons: string[];
}

export interface BasketItem {
  itemId: string;
  name: string;
  daysLeft: number;
  tier: Tier;
  urgency: number;
  valueInr: number;
}

export interface UseItUpResult {
  recipes: RecipeMatch[];
  basket: BasketItem[];
  meta: { mode: 'rescue' | 'coverage'; scanned: number; engine: 'rules'; pantryCount: number };
}

export interface ChefRecipe {
  title: string;
  description: string;
  servings: number;
  prepTime: number;
  cookTime: number;
  ingredients: { name: string; quantity: string; fromPantry: boolean }[];
  steps: string[];
  tip?: string;
  /** set when the recipe is an existing SAVORA recipe (rules fallback) */
  recipeId?: string;
}

export interface ChefResult {
  recipe: ChefRecipe | null;
  rescued: RescuedItem[];
  alternatives: RecipeMatch[];
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; fallbackReason?: string };
}

export interface MoneyTotals {
  count: number;
  grams: number;
  valueInr: number;
  co2Kg: number;
}

export interface WeeklyBucket {
  weekStart: string;
  consumedValue: number;
  donatedValue: number;
  wastedValue: number;
  co2Avoided: number;
  co2Wasted: number;
}

export interface BadgeState {
  id: string;
  label: string;
  description: string;
  earned: boolean;
  progress: number;
  threshold: number;
}

export interface WasteTip {
  foodId?: string;
  name: string;
  wastedValue: number;
  times: number;
  topReason?: string;
  text: string;
}

export interface Analytics {
  weeks: number;
  from: string;
  to: string;
  totals: { consumed: MoneyTotals; wasted: MoneyTotals; donated: MoneyTotals };
  moneyRescued: number;
  moneyWasted: number;
  co2Avoided: number;
  co2Wasted: number;
  rescuedCount: number;
  wasteRatePct: number;
  byCategory: { category: string; label: string; wastedValue: number; consumedValue: number }[];
  byReason: { reason: string; label: string; count: number; valueInr: number }[];
  weekly: WeeklyBucket[];
  score: { value: number | null; grade: string | null; reason?: 'not_enough_data' };
  streak: { current: number; best: number };
  badges: BadgeState[];
  tips: WasteTip[];
  firstActivityAt: string | null;
}

export interface ResolveResultDTO {
  resolved: PantryItemDTO;
  remaining: PantryItemDTO | null;
  impact: ImpactSnapshot;
}

/** `GET /api/pantry/match/:recipeId` */
export type PantryMatchDTO = RecipeMatch & { pantryCount: number };

/** `POST /api/pantry/cook` */
export interface CookResultDTO {
  dryRun: boolean;
  deductions: { itemId: string; itemName: string; ingredient: string; quantity: number; unit: string; grams: number; daysLeft: number; full: boolean }[];
  skipped: { ingredient: string; reason: 'unknown_amount' | 'unknown_stock_weight' }[];
  missing: { ingredient: string; reason: 'absent' | 'expired' | 'insufficient'; shortGrams?: number }[];
  applied: { itemId: string; itemName: string; quantity: number; unit: string; rescued: boolean; valueInr: number }[];
}
