/** Client-safe DTOs of the shopping-list feature (no mongoose imports). */
import type { AddedBy, BaseUnit, Confidence, PriceSource } from './lib/types';

export type { AddedBy, BaseUnit, Confidence, PriceSource };
export type ListStatus = 'active' | 'completed' | 'archived';
export type StorageLocation = 'pantry' | 'fridge' | 'freezer';

export interface ShoppingItemDTO {
  _id: string;
  key: string;
  name: string;
  foodId?: string;
  /** still to buy, BASE unit (g | ml | piece), before pack rounding */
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
  pantryValue: number;
  pantryUse: { item: string; name: string; qty: number; expiresAt?: string }[];
  pack?: { label: string; size: number; count: number; loose: boolean; bought: number; leftover: number };
  priceSource: PriceSource;
  estimated: boolean;
  unquantified: boolean;
  optional: boolean;
  storeMatch?: { score: number; confidence: Confidence; unit: string; price: number };
  sources: { recipe?: string; title: string; qty: number }[];
  prep: string[];
  movedToPantry: boolean;
}

export interface ListTotalsDTO {
  estimatedCost: number;
  itemCount: number;
  checkedCount: number;
  neededCost: number;
  pantrySavings: number;
  wasteCost: number;
  unpricedCount: number;
}

export interface ShoppingListDTO {
  _id: string;
  name: string;
  source: { type: 'manual' | 'meal_plan' | 'recipes'; mealPlan?: string; recipes?: string[] };
  items: ShoppingItemDTO[];
  totals: ListTotalsDTO;
  status: ListStatus;
  budget?: number;
  servings: { recipe: string; title: string; servings: number }[];
  generation?: { engine: string; at: string; applyPantry: boolean; warnings: string[]; skippedMeals: number; unparsed: string[] };
  actualTotal?: number;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListSummaryDTO {
  _id: string;
  name: string;
  status: ListStatus;
  sourceType: 'manual' | 'meal_plan' | 'recipes';
  itemCount: number;
  checkedCount: number;
  estimatedCost: number;
  budget?: number;
  actualTotal?: number;
  updatedAt: string;
}

export interface RecipeLite {
  _id: string;
  title: string;
  servings: number;
  image?: string;
}

export interface SourcesDTO {
  mealPlans: { _id: string; name: string; weekStart: string; mealCount: number; budget?: number }[];
  favorites: RecipeLite[];
  recipes: RecipeLite[];
}

export interface StoreIngredientDTO {
  _id: string;
  name: string;
  image: { url: string; publicId?: string };
  category: string;
  unit: string;
  pricePerUnit: number;
  stock: number;
  description?: string;
}

export interface StoreMatchDTO {
  itemId: string;
  name: string;
  confidence: Confidence;
  score: number;
  ingredient: StoreIngredientDTO;
  cartQty: number;
  cartCost: number;
  listCost: number;
  inStock: boolean;
  staple: boolean;
  note?: string;
}

export interface StoreViewDTO {
  matches: StoreMatchDTO[];
  summary: { matched: number; total: number; cartCost: number; listCost: number };
}

export interface SuggestionDTO {
  name: string;
  reason: string;
  category?: string;
  confidence: number;
  origin: 'rule' | 'ai';
}

export interface SuggestionsResponse {
  suggestions: SuggestionDTO[];
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean };
}

export interface InsightsDTO {
  accuracy: {
    n: number;
    meanAbsPctError: number | null;
    factor: number;
    trend: { name: string; date: string; estimated: number; actual: number }[];
  };
  frequent: { name: string; count: number }[];
}

export interface CompleteResult {
  list: ShoppingListDTO;
  moved: number;
  pantryItemIds: string[];
}
