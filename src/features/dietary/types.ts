/**
 * Shared dietary types (browser + server). Type-only imports from the food library, so importing this file never
 * pulls the food catalogue into a client bundle.
 */
import type { AllergenEvidence, AllergenFinding, AllergenLevel, FindingLayer } from '@/lib/food/allergens';
import type { AllergenId, DietId } from '@/lib/food/types';

export type { AllergenFinding, AllergenLevel, AllergenId, DietId };

/** Structural copy of ARCHITECTURE section 5 `UserProfile` (same shape as `@/types/user`). */
export interface ProfileDTO {
  dietType: DietId | 'none';
  allergens: AllergenId[];
  intolerances: string[];
  dislikedIngredients: string[];
  cuisinePreferences: string[];
  healthGoal: 'lose' | 'maintain' | 'gain' | 'muscle';
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
  sex?: 'male' | 'female' | 'other';
  age?: number;
  heightCm?: number;
  weightKg?: number;
  dailyCalorieTarget?: number;
  macroTargets?: { proteinG: number; carbsG: number; fatG: number };
  weeklyBudget?: number;
  householdSize: number;
  cookingSkill: 'beginner' | 'intermediate' | 'advanced';
}

export type Verdict = 'safe' | 'caution' | 'risky' | 'unsafe';

export interface SafetyWarning {
  severity: 'danger' | 'warning' | 'info';
  kind: 'allergen' | 'trace' | 'diet' | 'intolerance' | 'dislike' | 'uncertain';
  ingredient: string;
  message: string;
  allergen?: AllergenId;
  confidence?: number;
}

export interface SafetyBrief {
  score: number;
  verdict: Verdict;
  dangerCount: number;
  /** the most important warning, for card captions */
  top?: string;
}

export interface DietIssue {
  ingredient: string;
  reason: string;
}

export interface SafetyReport extends SafetyBrief {
  reliability: 'high' | 'medium' | 'low';
  /** every allergen finding of the recipe (not only the user's) */
  allergens: AllergenFinding[];
  /** findings that hit the user's profile allergens (non-trace and trace) */
  profileMatches: AllergenFinding[];
  diet: { required: DietId | null; compliant: boolean | null; violations: DietIssue[]; warnings: DietIssue[]; metrics?: Record<string, number> };
  warnings: SafetyWarning[];
  breakdown: { label: string; delta: number }[];
  suggestions: { ingredient: string; swap: string; reason: string }[];
  satisfiesDiets: DietId[];
  /** false when no profile was available: score/verdict are neutral (100 / safe) */
  personal: boolean;
  meta: { engine: 'rules' };
}

export type ScanSource = 'rules' | 'ai' | 'both';
export type ScanLayer = FindingLayer | 'ai';
/** One entry per allergen on a scanned label: strongest evidence, every ingredient it was seen in, and who found it. */
export type ScanFinding = Omit<AllergenFinding, 'evidence'> & {
  evidence: (Omit<AllergenEvidence, 'layer'> & { layer: ScanLayer })[];
  ingredients: string[];
  source: ScanSource;
};

export interface ScanResult {
  items: { text: string; parent?: string }[];
  allergens: ScanFinding[];
  additives: { code: string; name: string; note: string; ingredient: string }[];
  diets: Partial<Record<DietId, { compliant: boolean; reasons: string[] }>>;
  personal: { verdict: 'safe' | 'caution' | 'unsafe' | 'unknown'; matches: string[] } | null;
  risk: 'none' | 'low' | 'medium' | 'high';
  unrecognized: string[];
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; aiSkippedBecause?: string };
  scanId?: string;
}

export interface ScanSummary {
  _id: string;
  preview: string;
  itemCount: number;
  allergens: { id: AllergenId; level: AllergenLevel; confidence: number }[];
  additives: string[];
  verdict: 'safe' | 'caution' | 'unsafe' | 'unknown';
  engine: 'ai' | 'rules';
  updatedAt: string;
}

export interface SafeRecipe {
  _id: string;
  title: string;
  description: string;
  image: { url: string };
  category: string;
  prepTime: number;
  cookTime: number;
  servings: number;
  allergens: AllergenId[];
  dietTags: DietId[];
  calories?: number;
  safety: SafetyBrief;
}

export interface SafeRecipesResponse {
  recipes: SafeRecipe[];
  pagination: { page: number; limit: number; total: number; pages: number };
  filter: {
    mode: 'safe' | 'all';
    pushdown: { allergens: AllergenId[]; dietTags: DietId[]; dislikes: string[] };
    droppedByVerification: number;
    diet: DietId | 'none';
  };
  meta: { engine: 'rules' };
}
