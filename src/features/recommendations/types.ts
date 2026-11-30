/**
 * Shared types + constants of the recommendations feature. CLIENT-SAFE: no server imports (the browser bundle and
 * the RecipeInteraction model both import this file), only types from the isomorphic `@/lib/food`.
 */
import type { AllergenId, DietId } from '@/lib/food';

export const INTERACTION_TYPES = ['view', 'like', 'save', 'cook', 'dismiss'] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];

export const INTERACTION_SOURCES = [
  'detail',
  'home',
  'discover',
  'similar',
  'taste_quiz',
  'mood',
  'chef',
  'cook_mode',
  'seed',
] as const;
export type InteractionSource = (typeof INTERACTION_SOURCES)[number];

export const REC_MODES = ['balanced', 'pantry', 'trending', 'explore'] as const;
export type RecMode = (typeof REC_MODES)[number];

/** The five scored signals. */
export const SIGNAL_KEYS = ['content', 'cf', 'popularity', 'pantry', 'explore'] as const;
export type SignalKey = (typeof SIGNAL_KEYS)[number];
export type Components = Record<SignalKey, number>;

export const FLAVOR_TRAITS = ['spicy', 'sweet', 'tangy', 'creamy', 'savory', 'smoky', 'fresh', 'hearty', 'crispy'] as const;
export type FlavorTrait = (typeof FLAVOR_TRAITS)[number];

export const VIBES = ['comfort', 'healthy', 'indulgent', 'light', 'festive', 'protein', 'budget', 'impressive'] as const;
export type Vibe = (typeof VIBES)[number];

export type Tier = 'anonymous' | 'cold' | 'sparse' | 'warm';

/** Lightweight recipe card used by every recommendation surface. */
export interface RecipeCardDTO {
  _id: string;
  title: string;
  description: string;
  image: { url: string };
  category: string;
  dietType: string;
  cuisine?: string;
  tags: string[];
  prepTime: number;
  cookTime: number;
  totalTime: number;
  difficulty: string;
  servings: number;
  likeCount: number;
  source: string;
  allergens: AllergenId[];
  dietTags: DietId[];
  calories?: number;
  protein?: number;
}

export type ReasonKind = 'content' | 'cf' | 'popular' | 'pantry' | 'explore' | 'preference' | 'mood' | 'similar';
export interface RecReason {
  kind: ReasonKind;
  text: string;
}

export interface PantryMatchInfo {
  matched: string[];
  missing: string[];
  expiringSoon: string[];
  /** 0..1 share of non-staple ingredients you already have */
  coverage: number;
}

export type RecBadge = 'trending' | 'new' | 'ai';

export interface RecItem {
  recipe: RecipeCardDTO;
  /** 0..1 fused score */
  score: number;
  /** each signal 0..1 before weighting */
  components: Components;
  /** weight x component; sums to `score` (drives the stacked bar) */
  contributions: Components;
  reasons: RecReason[];
  pantry?: PantryMatchInfo;
  badges: RecBadge[];
  /** soft warnings, e.g. "contains dairy" for a lactose-intolerant user */
  cautions: string[];
}

export interface FilteredCounts {
  allergen: number;
  diet: number;
  disliked: number;
  dismissed: number;
  seen: number;
}

export interface ForYouMeta {
  engine: 'rules';
  algorithm: 'hybrid-v1';
  mode: RecMode;
  tier: Tier;
  personalised: boolean;
  /** effective weights after cold-start blending (sum to 1) */
  weights: Components;
  confidence: number;
  candidates: number;
  filtered: FilteredCounts;
  constraints: { diet: string; allergens: string[]; disliked: string[] };
  pantryItems: number;
}

export interface ForYouResponse {
  items: RecItem[];
  onboarding?: RecItem[];
  meta: ForYouMeta;
}

export interface SimilarResponse {
  items: RecItem[];
  meta: { engine: 'rules' };
}

export interface MoodFilters {
  maxMinutes: number | null;
  categories: string[];
  cuisines: string[];
  diet: DietId | 'none';
  flavors: FlavorTrait[];
  temperature: 'hot' | 'cold' | 'any';
  difficulty: 'Easy' | 'Medium' | 'Hard' | null;
  include: string[];
  exclude: string[];
  vibe: Vibe[];
  summary: string;
}

export interface MoodResponse {
  items: RecItem[];
  parsed: MoodFilters;
  interpretation: string;
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; relaxed: string[] };
}

export interface SavedRecipeDTO extends RecipeCardDTO {
  ingredients: { name: string; quantity: string; foodId?: string }[];
  steps: { stepNumber: number; instruction: string }[];
  tip?: string;
}

export interface ChefResponse {
  recipe: SavedRecipeDTO | null;
  suggestions?: RecItem[];
  warnings: string[];
  meta: { engine: 'ai' | 'rules'; model?: string; attempts: number; reason?: 'ai_unavailable' | 'timeout' };
}

export interface ExplainResponse {
  explanations: Record<string, string>;
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean };
}

export interface TasteSummary {
  tier: Tier;
  confidence: number;
  counts: Record<InteractionType, number>;
  topCuisines: { name: string; weight: number }[];
  flavors: { trait: FlavorTrait; value: number }[];
  topIngredients: string[];
  categoryMix: { category: string; share: number }[];
  likedTitles: string[];
  constraints: { diet: string; allergens: string[]; disliked: string[] };
  pantry: { active: number; expiringSoon: number };
}

export interface EvaluationResponse {
  users: number;
  heldOut: number;
  strategies: { name: string; hitRate10: number; mrr: number; ndcg10: number; coverage: number; diversity: number }[];
  note: string;
}
