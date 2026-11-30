import type { AllergenId, DietId, Nutrients } from '@/lib/food';
import type { PlannerDiet, Priority, Slot, Targets } from './lib/config';

export type { PlannerDiet, Priority, Slot, Targets };

// ---------------------------------------------------------------------------------------------------------
// Optimiser-side recipe model
// ---------------------------------------------------------------------------------------------------------

export interface PlannerLine {
  foodId: string;
  name: string;
  /** grams PER SERVING */
  grams: number;
  /** INR per gram */
  pricePerG: number;
  category: string;
  staple: boolean;
}

export interface PlannerRecipe {
  id: string;
  title: string;
  image?: string;
  category: string;
  cuisine: string;
  minutes: number;
  difficulty: string;
  servings: number;
  perServing: Nutrients;
  /** gross list price of ONE serving (INR) */
  grossPS: number;
  lines: PlannerLine[];
  allergens: AllergenId[];
  dietTags: DietId[];
  /** legacy `Recipe.dietType` label (Balanced | Keto | Vegan | ...) */
  legacyDiet: string;
  ingredientNames: string[];
  /** foodId contributing the most protein (variety term) */
  proteinFood?: string;
  coverage: number;
}

export interface Constraints {
  dietType: DietId | 'none';
  allergens: AllergenId[];
  dislikes: string[];
  maxCookMinutes?: number;
}

export interface PlanSettings {
  householdSize: number;
  slots: Slot[];
  priority: Priority;
  usePantry: boolean;
  fastDays: number[];
  constraints: Constraints;
  mode: 'optimizer' | 'ai';
  theme?: string;
}

// ---------------------------------------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------------------------------------

export interface RecipeLite {
  _id: string;
  title: string;
  image?: { url: string } | null;
  category?: string;
  cuisine?: string;
  prepTime?: number;
  cookTime?: number;
  /** prep + cook minutes */
  minutes?: number;
  servings?: number;
  dietTags?: DietId[];
  allergens?: AllergenId[];
}

export interface MealView {
  _id?: string;
  slot: Slot;
  recipe?: RecipeLite | null;
  customTitle?: string;
  servings: number;
  estimatedCost: number;
  nutrition: Nutrients;
  portion: number;
  locked: boolean;
  source: 'optimizer' | 'ai' | 'manual' | 'swap';
}

export interface DayView {
  date: string;
  dayIndex: number;
  fasting?: boolean;
  meals: MealView[];
}

export interface OptimizerInfo {
  seed: number;
  seedNonce: number;
  engine: 'ai' | 'rules';
  model?: string;
  algorithm: string;
  iterations: number;
  restarts: number;
  accepted: number;
  elapsedMs: number;
  truncated: boolean;
  initialJ: number;
  finalJ: number;
  trace: number[];
  /** initial SA temperature (the schedule is geometric down to 0.5 % of it) */
  t0?: number;
  components: { before: Record<string, number>; after: Record<string, number> };
  aiRationale?: string;
  aiTips?: string[];
}

export interface PlanTotals {
  cost: number;
  nutrition: Nutrients;
  netCost?: number;
  pantrySavings?: number;
  pantryAsOf?: string;
}

export interface PlanFlag {
  level: 'high' | 'warn' | 'info';
  type: 'allergen' | 'diet' | 'budget' | 'empty' | 'data';
  message: string;
  dayIndex?: number;
  slot?: Slot;
}

export interface PlanInsight {
  level: 'good' | 'info' | 'warn';
  text: string;
}

export interface DayAnalysis {
  dayIndex: number;
  date: string;
  fasting: boolean;
  nutrition: Nutrients;
  target: Targets;
  slotKcal: Record<Slot, number>;
  gross: number;
  net: number;
}

export interface PlanAnalysis {
  days: DayAnalysis[];
  weekly: {
    grossCost: number;
    netCost: number;
    pantrySavings: number;
    budget: number;
    budgetUsedPct: number;
    avgNutrition: Nutrients;
    /** % of target for calories / protein / carbs / fat / fibre */
    targetPct: { calories: number; protein: number; carbs: number; fat: number; fiber: number };
    sodiumPct: number;
    mealCount: number;
  };
  costByGroup: { group: string; cost: number; pct: number }[];
  priciestMeals: { dayIndex: number; slot: Slot; title: string; cost: number }[];
  variety: { distinctRecipes: number; repeats: number; cuisines: number; score: number };
  overlap: { ratio: number; sharedFoods: string[] };
  pantry: { used: { name: string; grams: number }[]; unusedExpiring: { name: string; daysLeft: number }[] };
  flags: PlanFlag[];
  insights: PlanInsight[];
  asOf: string;
}

export interface PlanView {
  _id?: string;
  name: string;
  weekStart: string;
  dietType: PlannerDiet | string;
  budget: { weekly: number; currency: 'INR' };
  targets: Targets;
  days: DayView[];
  totals: PlanTotals;
  generatedBy: 'manual' | 'optimizer' | 'ai';
  status: 'draft' | 'active' | 'archived';
  settings?: PlanSettings;
  optimizer?: OptimizerInfo;
  createdAt?: string;
  updatedAt?: string;
  analysis: PlanAnalysis;
}

export interface PlanSummary {
  _id: string;
  name: string;
  weekStart: string;
  dietType: string;
  status: 'draft' | 'active' | 'archived';
  generatedBy: string;
  budget: { weekly: number; currency: 'INR' };
  totals: PlanTotals;
  updatedAt?: string;
}

export interface Feasibility {
  status: 'ok' | 'over_budget';
  lowerBound: number;
  achievableMin: number;
  recommendedBudget: number;
  poolBySlot: Record<Slot, number>;
  warnings: string[];
}

export interface GenerateMeta {
  engine: 'ai' | 'rules';
  model?: string;
  cached?: boolean;
  fallbackReason?: string;
  algorithm: string;
  seed: number;
  seedNonce: number;
  iterations: number;
  restarts: number;
  accepted: number;
  elapsedMs: number;
  truncated: boolean;
  initialJ: number;
  finalJ: number;
  trace: number[];
  t0?: number;
  components: { before: Record<string, number>; after: Record<string, number> };
  aiChanged?: number;
  rejectedAliases?: number;
  themeTitle?: string;
}

export type GenerateResult = PlanView & { feasibility: Feasibility; meta: GenerateMeta };

export interface Alternative {
  recipe: RecipeLite;
  portion: number;
  deltaCost: number;
  deltaKcal: number;
  deltaProtein: number;
  deltaJ: number;
  reasons: string[];
}

export interface GenerateInput {
  name?: string;
  weekStart: string;
  dietType: PlannerDiet;
  budget: number;
  householdSize: number;
  targets?: Targets;
  slots?: Slot[];
  constraints?: Partial<Constraints>;
  priority?: Priority;
  usePantry?: boolean;
  fastDays?: number[];
  mode?: 'optimizer' | 'ai';
  theme?: string;
  seedNonce?: number;
  dryRun?: boolean;
  iterations?: number;
}
