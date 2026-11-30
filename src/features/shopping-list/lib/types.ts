/**
 * Shopping-list engine types. The engine (`lib/*`) is pure: it never touches the database and only reaches the
 * food knowledge base through an injected {@link EngineEnv} (see `defaultEnv.ts`), so unit tests can run on
 * fixture foods.
 *
 * ## Units (binding for every consumer of ShoppingList items)
 * `quantity` / `unit` of a stored item = amount still to be bought for the sources (after pantry subtraction,
 * before pack rounding) in a BASE unit: 'g' | 'ml' | 'piece'. Never kg / L / cups.
 */
import type { FoodItem, ParsedIngredient } from '@/lib/food/types';

export type BaseUnit = 'g' | 'ml' | 'piece';
export type StorageLoc = 'pantry' | 'fridge' | 'freezer';
export type PriceSource = 'store' | 'estimate' | 'manual' | 'none';
export type Confidence = 'high' | 'medium' | 'low';
export type AddedBy = 'auto' | 'user' | 'ai';

export interface EngineEnv {
  findFood(name: string): FoodItem | null;
  getFoodById(id: string): FoodItem | null;
  parseRecipeIngredient(name: string, quantity: string): ParsedIngredient;
  parseLine(line: string): ParsedIngredient;
  /** Multiplier that turns the parser's range midpoint into the range's upper bound ("2-3" -> 1.2). */
  rangeFactor(quantity: string): number;
  /** INR price of `grams` of `food` (generic fallback price when the food is unknown). */
  unitPrice(food: FoodItem | null, grams: number): { cost: number; estimated: boolean };
  shelfLifeDays(food: FoodItem | null, loc: StorageLoc): number | null;
}

/** Per-recipe contribution to a requirement (traceability: "needed for Dal Tadka"). */
export interface SourceRef {
  recipe?: string;
  title: string;
  /** base-unit quantity contributed */
  qty: number;
}

/** What the sources need in total, before pantry / packs / prices. */
export interface Requirement {
  /** food id, else canonical name + '|' + unit */
  key: string;
  name: string;
  foodId?: string;
  unit: BaseUnit;
  gross: number;
  sources: SourceRef[];
  prep: string[];
  optional: boolean;
  /** "to taste" - nothing quantified */
  unquantified: boolean;
  /** low-confidence quantity (unparsed text / defaulted) */
  estimated: boolean;
}

export interface PantryUse {
  item: string;
  name: string;
  qty: number;
  expiresAt: Date | string;
}

export interface PackPart {
  size: number;
  count: number;
}

export interface PackPlan {
  label: string;
  /** size of the (largest) pack used, base units */
  size: number;
  /** total number of packs (loose goods: number of `size` steps) */
  count: number;
  loose: boolean;
  /** base units actually bought (>= quantity) */
  bought: number;
  leftover: number;
}

export interface StoreMatchInfo {
  score: number;
  confidence: Confidence;
  /** the store's own unit string ("kg", "500g", "dozen") */
  unit: string;
  /** store price per `unit` */
  price: number;
}

/** A shopping-list item as stored (without Mongo's _id / subdoc bookkeeping). */
export interface BuiltItem {
  key: string;
  name: string;
  foodId?: string;
  quantity: number;
  unit: BaseUnit;
  aisle: string;
  estimatedCost: number;
  checked: boolean;
  inPantry: boolean;
  storeIngredient?: string;
  notes?: string;
  addedBy: AddedBy;
  grossQty: number;
  pantryQty: number;
  /** INR value of the pantry stock used (for the "pantry saved" figure) */
  pantryValue: number;
  pantryUse: PantryUse[];
  pack?: PackPlan;
  priceSource: PriceSource;
  estimated: boolean;
  unquantified: boolean;
  optional: boolean;
  storeMatch?: StoreMatchInfo;
  sources: SourceRef[];
  prep: string[];
  movedToPantry: boolean;
}

/** BuiltItem plus the persisted identity. */
export interface StoredItem extends BuiltItem {
  _id?: string;
  pantryItem?: string;
  purchasedAt?: Date | string;
}

export interface StoreIngredientLite {
  _id: string;
  name: string;
  category: string;
  /** free-form: "kg", "500g", "250ml", "dozen", "piece", "bunch", "liter" */
  unit: string;
  pricePerUnit: number;
  stock: number;
}

export interface ListTotals {
  estimatedCost: number;
  itemCount: number;
  neededCost: number;
  pantrySavings: number;
  wasteCost: number;
  unpricedCount: number;
}
