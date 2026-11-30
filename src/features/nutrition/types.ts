import type { DietId, Nutrients } from '@/lib/food';

/** Shared types of the nutrition feature (server + client). Pure type module: no runtime imports. */

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type Meal = (typeof MEALS)[number];

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
export type Goal = 'lose' | 'maintain' | 'gain' | 'muscle';
export type Sex = 'male' | 'female' | 'other';

// ---------------------------------------------------------------- analysis

export type ItemStatus = 'matched' | 'estimated_qty' | 'ai' | 'unknown' | 'skipped';
export type Confidence = 'high' | 'medium' | 'low';

export interface AnalysisItem {
  raw: string;
  name: string;
  amount: number | null;
  unit: string | null;
  grams: number | null;
  foodId?: string;
  foodName?: string;
  status: ItemStatus;
  confidence: Confidence | null;
  nutrients: Nutrients | null;
  note?: string;
}

export type NutriGrade = 'A' | 'B' | 'C' | 'D' | 'E';

export interface NutriScoreResult {
  score: number;
  grade: NutriGrade;
  kind: 'food' | 'beverage';
  points: {
    negative: { energy: number; sugars: number; satFat: number; sodium: number };
    positive: { fibre: number; protein: number; fvl: number };
    proteinCounted: boolean;
  };
  /** the per-100 g values the score was computed from */
  per100: Nutrients;
  fvlPct: number;
  /** "what would move this up a grade" (absent for grade A) */
  hint?: string;
}

export interface LabelRow {
  key: 'fat' | 'saturatedFat' | 'cholesterol' | 'sodium' | 'carbs' | 'fiber' | 'sugar' | 'protein';
  label: string;
  /** FDA-rounded amount as shown */
  text: string;
  amount: number;
  unit: 'g' | 'mg';
  /** % Daily Value (nearest 1 %) or null when FDA gives none (total sugars, protein) */
  dv: number | null;
  indent: boolean;
  bold: boolean;
}

export interface LabelModel {
  servings: number;
  servingText: string;
  calories: number;
  rows: LabelRow[];
  footnote: string;
}

export interface CoverageInfo {
  /** 0..1, weight-weighted */
  score: number;
  matched: number;
  estimated: number;
  ai: number;
  unknown: number;
}

export interface AnalysisMeta {
  /** strictly 'ai' | 'rules' (ARCHITECTURE section 8) */
  engine: 'ai' | 'rules';
  model?: string;
  cached?: boolean;
  /** how many items were estimated by the AI */
  aiItems?: number;
  aiSkipped?: 'unavailable' | 'no_unknowns' | 'rejected';
}

export interface NutritionAnalysis {
  servings: number;
  items: AnalysisItem[];
  total: Nutrients;
  perServing: Nutrients;
  /** sum of ingredient weights as listed */
  rawGrams: number;
  /** water-balance estimate of the finished dish weight */
  cookedGrams: number;
  servingGrams: number;
  coverage: CoverageInfo;
  unknown: string[];
  nutriScore: NutriScoreResult | null;
  label: LabelModel;
  macroPct: { protein: number; carbs: number; fat: number };
  warnings: string[];
  meta: AnalysisMeta;
}

export interface RecipeSummary {
  _id: string;
  title: string;
  servings: number;
  category?: string;
  image?: { url: string };
}

export type RecipeAnalysisResponse = NutritionAnalysis & { recipe: RecipeSummary };

export interface FoodHit {
  id: string;
  name: string;
  category: string;
  per100g: Nutrients;
  pieceGrams?: number;
}

export interface RecipeHit {
  _id: string;
  title: string;
  servings: number;
  category?: string;
  image?: { url: string };
  caloriesPerServing?: number;
}

// ---------------------------------------------------------------- calculator

export interface CalcInputs {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel;
  goal: Goal;
  rateKgPerWeek?: number;
  bmrMethod?: 'mifflin' | 'harris' | 'katch' | 'average';
  bodyFatPct?: number;
  population?: 'who' | 'asian';
  dietType?: DietId | 'none';
  targetWeightKg?: number;
}

export type BmiCategory = 'underweight' | 'normal' | 'overweight' | 'obese';

export interface CalcResult {
  bmr: { mifflin: number; harris: number; katch: number | null; used: number; method: 'mifflin' | 'harris' | 'katch' | 'average' };
  tdee: number;
  /** TDEE for every activity level (for the comparison bars) */
  activityTdee: Record<ActivityLevel, number>;
  goal: { goal: Goal; deltaKcal: number; rateKgPerWeek: number };
  calorieTarget: number;
  macros: { proteinG: number; carbsG: number; fatG: number; proteinPct: number; carbsPct: number; fatPct: number };
  fibreG: number;
  sodiumLimitMg: number;
  sugarLimitG: number;
  bmi: { value: number; category: BmiCategory; label: string; population: 'who' | 'asian' };
  healthyRangeKg: [number, number];
  waterMl: number;
  waterGlasses: number;
  warnings: string[];
}

export interface WeightPoint {
  week: number;
  weightKg: number;
}

// ---------------------------------------------------------------- log

export interface Targets {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  /** false when the user never saved targets and the defaults are used */
  isDefault: boolean;
}

export interface LogEntry {
  _id: string;
  date: string;
  meal: Meal;
  source: 'recipe' | 'food' | 'custom';
  name: string;
  recipe?: string;
  foodId?: string;
  portion: { amount: number; unit: 'serving' | 'g' };
  nutrients: Nutrients;
  coverage?: number;
  loggedAt: string;
}

export interface DayView {
  date: string;
  entries: LogEntry[];
  totals: Nutrients;
  byMeal: Record<Meal, Nutrients>;
  targets: Targets;
}

export interface DayTotal {
  date: string;
  nutrients: Nutrients;
  entryCount: number;
  logged: boolean;
  /** kcal per meal */
  byMeal: Record<Meal, number>;
}

export type DayStatus = 'none' | 'under' | 'on' | 'over';

export interface SeriesPoint extends DayTotal {
  sma7: number | null;
  status: DayStatus;
}

export interface LogStats {
  days: number;
  loggedDays: number;
  completeness: number;
  avgCalories: number;
  avgProtein: number;
  avgCarbs: number;
  avgFat: number;
  avgFiber: number;
  avgSodium: number;
  /** 0..100 of logged days within 85-110 % of target */
  adherencePct: number;
  streak: number;
  bestDay: { date: string; calories: number } | null;
  highestDay: { date: string; calories: number } | null;
  /** share of calories from P / C / F (0..100) */
  macroSplit: { protein: number; carbs: number; fat: number };
}

export interface RangeView {
  days: SeriesPoint[];
  stats: LogStats;
  targets: Targets;
}

export type InsightSeverity = 'good' | 'info' | 'warn';

export interface CoachInsight {
  id: string;
  severity: InsightSeverity;
  title: string;
  detail: string;
  nutrient?: string;
}

export interface CoachAi {
  headline: string;
  paragraph: string;
  tips: string[];
}

export interface CoachResponse {
  insights: CoachInsight[];
  ai: CoachAi | null;
  /** days of data the insights are based on */
  basedOnDays: number;
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; reason?: 'not_enough_data' | 'unavailable' };
}

export interface TargetsResponse {
  dailyCalorieTarget?: number;
  macroTargets?: { proteinG: number; carbsG: number; fatG: number };
  biometrics: {
    sex?: Sex;
    age?: number;
    heightCm?: number;
    weightKg?: number;
    activityLevel?: ActivityLevel;
    healthGoal?: Goal;
    dietType?: DietId | 'none';
  };
  suggestion: CalcResult | null;
}

// ---------------------------------------------------------------- AI estimates

/** A validated AI estimate for one unknown ingredient line (per-100 g values + the weight of the line). */
export interface AiEstimate {
  /** index of the entry in the analysed list */
  index: number;
  name: string;
  grams: number;
  per100g: Nutrients;
  confidence: Confidence;
  note?: string;
}
