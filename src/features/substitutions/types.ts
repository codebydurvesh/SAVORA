/**
 * Ingredient Substitution - shared types (isomorphic: safe to import from client components).
 */
import type { AllergenId, DietId, FoodItem, Nutrients } from '@/lib/food';

export const CONTEXTS = ['baking', 'cooking', 'raw', 'frying'] as const;
export type Context = (typeof CONTEXTS)[number];

export const REASONS = ['any', 'allergy', 'diet', 'unavailable', 'healthier', 'cheaper'] as const;
export type ReasonId = (typeof REASONS)[number];

export const GOAL_IDS = ['vegan', 'vegetarian', 'egg_free', 'dairy_free', 'gluten_free', 'nut_free', 'lower_calorie'] as const;
export type GoalId = (typeof GOAL_IDS)[number];

export const GROUPS = [
  'dairy',
  'dairy_alt',
  'egg_binder',
  'flour_starch',
  'grain_pasta',
  'fat_oil',
  'sweetener',
  'protein',
  'veg_aromatic',
  'herb_spice',
  'condiment_liquid',
  'baking_misc',
  'nut_seed_fruit',
  'other',
] as const;
export type Group = (typeof GROUPS)[number];

export type Role =
  | 'binder'
  | 'leavener'
  | 'fat'
  | 'moisture'
  | 'sweetener'
  | 'acid'
  | 'thickener'
  | 'protein'
  | 'umami'
  | 'aroma'
  | 'structure'
  | 'colour'
  | 'crunch'
  | 'base';

export type NodeFlag = 'animal' | 'meat' | 'seafood' | 'egg' | 'dairy' | 'honey' | 'root' | 'lowLactose' | 'countable' | 'composite';

/** What the AI said about a substitute it proposed (graph nodes never use this). */
export interface DeclaredDiets {
  vegan: boolean;
  vegetarian: boolean;
  glutenFree: boolean;
  dairyFree: boolean;
  nutFree: boolean;
}

export interface NodeCaution {
  allergen: AllergenId;
  text: string;
}

/** A node of the knowledge graph (also used for AI-proposed substitutes, with `source: 'ai'`). */
export interface NodeSpec {
  id: string;
  name: string;
  group: Group;
  aliases: string[];
  allergens: AllergenId[];
  flags: NodeFlag[];
  roles: Role[];
  /** How to prepare a composite substitute (flax egg, milk + lemon ...). */
  prep?: string;
  /** Name used when the substitute is written into an ingredient list (defaults to `name`). */
  listName?: string;
  /** Text handed to `findFood` to find the catalogue entry; '' = none (composites). */
  foodHint?: string;
  /** catalogue food used ONLY for nutrition / cost deltas (never for safety) */
  nutritionHint?: string;
  caution?: NodeCaution;
  source?: 'graph' | 'ai';
  declared?: DeclaredDiets;
  /** AI node whose catalogue entry is unknown (cannot be cross-checked). */
  unverified?: boolean;
}

export interface EdgeSpec {
  from: string;
  to: string;
  /** multiplier in the SAME unit as the original */
  ratio: number;
  /** explicit replacement for ONE unit of a counted original, e.g. "1 tbsp ground flaxseed + 3 tbsp water" */
  per?: string;
  contexts: Context[];
  flavour: 0 | 1 | 2 | 3;
  texture: 0 | 1 | 2 | 3;
  confidence: number;
  note: string;
}

export interface Candidate {
  node: NodeSpec;
  ratio: number;
  per?: string;
  contexts: Context[];
  flavour: number;
  texture: number;
  /** graph quality (product of edge qualities, decayed per extra hop) */
  q: number;
  /** product of edge confidences (decayed per extra hop) - shown to the user */
  confidence: number;
  hops: 1 | 2;
  /** node ids, source first */
  path: string[];
  source: 'graph' | 'ai';
  directEdge?: EdgeSpec;
  notes: string;
}

export type ContextFit = 'ideal' | 'adjacent' | 'poor';

export interface PantryHit {
  have: boolean;
  enough: boolean | null;
  expiresInDays?: number;
}

export interface SubstituteDTO {
  id: string;
  name: string;
  group: string;
  /** multiplier, same unit as the original (butter 1 cup -> ghee 0.8 cup) */
  ratio: number;
  /** "3 : 4"  or  "per 1 unit: 1 tbsp ground flaxseed + 3 tbsp water" */
  ratioLabel: string;
  scaledQty?: string;
  notes: string;
  /** rule-based food-science sentence, always present */
  why: string;
  prep?: string;
  /** 0-100 */
  score: number;
  confidence: number;
  hops: 1 | 2;
  /** node names, source first */
  path: string[];
  contexts: Context[];
  contextFit: ContextFit;
  flavourImpact: number;
  textureImpact: number;
  tags: { diets: DietId[]; allergens: AllergenId[] };
  safety: { cautions: string[]; unverified: boolean };
  pantry?: PantryHit;
  /** absolute delta for the equivalent amount; null = catalogue miss */
  nutritionDelta: Partial<Nutrients> | null;
  costDelta: { amount: number; pct: number } | null;
  breakdown: { graph: number; context: number; pantry: number | null; cost: number; nutrition: number };
  community?: { up: number; down: number; mine: 1 | -1 | null };
  source: 'graph' | 'ai';
}

export interface ExcludedDTO {
  name: string;
  reason: string;
}

export interface ResolvedDTO {
  id: string;
  name: string;
  group: string;
}

export interface SubstituteMeta {
  engine: 'rules' | 'ai';
  model?: string;
  cached: boolean;
  fallback?: string;
  graph: { nodes: number; edges: number };
  constraints: { allergens: AllergenId[]; diets: DietId[]; intolerances: string[] };
  /** share (0..1) of returned substitutes that have catalogue data */
  foodCoverage: number;
  aiAvailable?: boolean;
  ms: number;
}

export interface SubstitutesResponse {
  ingredient: string;
  resolved: ResolvedDTO | null;
  context: Context;
  contextSource: 'query' | 'recipe' | 'default';
  reason: ReasonId;
  substitutes: SubstituteDTO[];
  excluded: ExcludedDTO[];
  meta: SubstituteMeta;
}

export interface RecipeRowSwaps {
  index: number;
  name: string;
  resolvedId: string | null;
  substitutes: SubstituteDTO[];
  excludedCount: number;
}

export interface RecipeSwapsResponse {
  recipeId: string;
  context: Context;
  rows: RecipeRowSwaps[];
  meta: SubstituteMeta;
}

export interface SuggestItem {
  name: string;
  kind: 'node' | 'food';
  id: string;
  group?: string;
  hasSubstitutes: boolean;
}

export interface PopularItem {
  from: string;
  to: string;
  fromName: string;
  toName: string;
  ratioLabel: string;
  why: string;
  votes?: number;
  kcalDeltaPct?: number | null;
}

export interface ExplainItem {
  from: string;
  to: string;
  why: string;
  science: string[];
  tips: string[];
  engine: 'ai' | 'rules' | 'static';
}

// ----- transform -----

export interface Snap {
  perServing: Nutrients;
  cost: { total: number; perServing: number };
  allergens: AllergenId[];
  dietTags: DietId[];
  coverage: number;
}

export interface SwapAlternative {
  id: string;
  name: string;
  score: number;
}

export interface TransformSwap {
  index: number;
  original: { name: string; quantity: string };
  /** `display` is the full human string: `1 1/2 cups Soy milk` or `2 tbsp ground flaxseed + 6 tbsp water` */
  substitute: { id: string; name: string; qty: string; display: string; prep?: string };
  ratioLabel: string;
  notes: string;
  flavourImpact: number;
  textureImpact: number;
  /** 'goal:vegan' | 'pick' | 'alternative' | 'calorie' */
  reason: string;
  alternatives: SwapAlternative[];
}

export interface TransformResultDTO {
  recipe: { id: string; title: string; servings: number; category: string };
  goals: GoalId[];
  status: 'complete' | 'partial' | 'unchanged';
  swaps: TransformSwap[];
  unresolved: { index: number; name: string; reason: string }[];
  unverified: string[];
  before: Snap;
  after: Snap;
  delta: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    sugar: number;
    sodium: number;
    saturatedFat: number;
    costPerServing: number;
    costPct: number;
  };
  newIngredients: { name: string; quantity: string }[];
  steps: { rewritten: number; added: string[] };
  objective: { algorithm: 'exhaustive-topk' | 'mc-knapsack' | 'none'; evaluated: number; value: number };
  notes: string[];
  meta: { engine: 'rules'; ms: number };
}

export interface VoteSummary {
  up: number;
  down: number;
  mine: 1 | -1 | null;
}

/** keyed by `${fromId}>${toId}` */
export type CommunityIndex = Map<string, { up: number; down: number; mine: 1 | -1 | null }>;

export interface PantryEntry {
  name: string;
  grams: number | null;
  expiresInDays: number | null;
}
export type PantryIndex = Map<string, PantryEntry>;

export interface ProfileSlice {
  allergens: AllergenId[];
  dietType: DietId | 'none';
  intolerances: string[];
  dislikedIngredients: string[];
  healthGoal: 'lose' | 'maintain' | 'gain' | 'muscle';
}

export interface RankDeps {
  /** structural lookup (safety + flags) */
  food: (node: NodeSpec) => FoodItem | null;
  /** nutrition / cost lookup (falls back to `food`) */
  nutri?: (node: NodeSpec) => FoodItem | null;
  now: Date;
}
