import { Schema, model, models, type Model, type Types } from 'mongoose';
import type { Nutrients } from '@/lib/food/types';

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];
export const MEAL_PLAN_GENERATORS = ['manual', 'optimizer', 'ai'] as const;
export type MealPlanGenerator = (typeof MEAL_PLAN_GENERATORS)[number];
export const MEAL_PLAN_STATUSES = ['draft', 'active', 'archived'] as const;
export type MealPlanStatus = (typeof MEAL_PLAN_STATUSES)[number];

export interface IPlannedMeal {
  _id?: Types.ObjectId;
  slot: MealSlot;
  recipe?: Types.ObjectId;
  /** Free-text meal when no recipe is attached ("Leftover dal + rice"). */
  customTitle?: string;
  /** HOUSEHOLD portions for this meal = householdSize x portion (ingredient factor = servings / recipe.servings). */
  servings: number;
  /** GROSS list-price INR for `servings` servings (never pantry-adjusted). */
  estimatedCost: number;
  /** PER PERSON for one portion = recipe.perServing x portion. */
  nutrition: Nutrients;
  /** per-person portion multiplier (0.5-2). */
  portion?: number;
  /** locked meals are kept by "re-optimise". */
  locked?: boolean;
  source?: 'optimizer' | 'ai' | 'manual' | 'swap';
}

export interface IPlanDay {
  _id?: Types.ObjectId;
  date: Date;
  /** 0-6, counted from `weekStart`. */
  dayIndex: number;
  /** a light fasting day (Fasting 5:2 mode) */
  fasting?: boolean;
  meals: IPlannedMeal[];
}

export interface IPlanSettings {
  householdSize: number;
  slots: MealSlot[];
  priority: 'savings' | 'balanced' | 'nutrition';
  usePantry: boolean;
  fastDays: number[];
  constraints: { dietType: string; allergens: string[]; dislikes: string[]; maxCookMinutes?: number };
  mode: 'optimizer' | 'ai';
  theme?: string;
}

export interface IPlanOptimizer {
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
  /** <= 60 best-J samples */
  trace: number[];
  /** initial SA temperature */
  t0?: number;
  components: { before: Record<string, number>; after: Record<string, number> };
  aiRationale?: string;
  aiTips?: string[];
}

/** A weekly meal plan. Owned by the meal-planner feature. */
export interface IMealPlan {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  name: string;
  weekStart: Date;
  dietType: string;
  budget: { weekly: number; currency: 'INR' };
  targets: { calories: number; protein: number; carbs: number; fat: number };
  days: IPlanDay[];
  /**
   * `cost` = GROSS weekly household list price (sum of meal costs); `nutrition` = PER PERSON DAILY AVERAGE.
   * `netCost` / `pantrySavings` are a snapshot as of `pantryAsOf` (the API recomputes them on every read).
   */
  totals: { cost: number; nutrition: Nutrients; netCost?: number; pantrySavings?: number; pantryAsOf?: Date };
  generatedBy: MealPlanGenerator;
  status: MealPlanStatus;
  settings?: IPlanSettings;
  optimizer?: IPlanOptimizer;
  createdAt: Date;
  updatedAt: Date;
}

const num0 = { type: Number, default: 0 };

const nutrientsSchema = new Schema<Nutrients>(
  {
    calories: num0,
    protein: num0,
    carbs: num0,
    fat: num0,
    fiber: num0,
    sugar: num0,
    sodium: num0,
    saturatedFat: num0,
    cholesterol: num0,
  },
  { _id: false }
);

const plannedMealSchema = new Schema<IPlannedMeal>({
  slot: { type: String, enum: MEAL_SLOTS, required: true },
  recipe: { type: Schema.Types.ObjectId, ref: 'Recipe' },
  customTitle: { type: String, trim: true, maxlength: 160 },
  servings: { type: Number, default: 1, min: 0 },
  estimatedCost: { type: Number, default: 0, min: 0 },
  nutrition: { type: nutrientsSchema, default: () => ({}) },
  portion: { type: Number, default: 1, min: 0, max: 4 },
  locked: { type: Boolean, default: false },
  source: { type: String, enum: ['optimizer', 'ai', 'manual', 'swap'], default: 'manual' },
});

const planDaySchema = new Schema<IPlanDay>({
  date: { type: Date, required: true },
  dayIndex: { type: Number, required: true, min: 0, max: 6 },
  fasting: { type: Boolean, default: false },
  meals: { type: [plannedMealSchema], default: [] },
});

const mealPlanSchema = new Schema<IMealPlan>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: [true, 'Plan name is required'], trim: true, maxlength: 120 },
    weekStart: { type: Date, required: true },
    dietType: { type: String, trim: true, default: 'none', maxlength: 40 },
    budget: {
      weekly: { type: Number, default: 0, min: 0 },
      currency: { type: String, enum: ['INR'], default: 'INR' },
    },
    targets: {
      calories: { type: Number, default: 0, min: 0 },
      protein: { type: Number, default: 0, min: 0 },
      carbs: { type: Number, default: 0, min: 0 },
      fat: { type: Number, default: 0, min: 0 },
    },
    days: { type: [planDaySchema], default: [] },
    totals: {
      cost: { type: Number, default: 0, min: 0 },
      nutrition: { type: nutrientsSchema, default: () => ({}) },
      netCost: { type: Number, min: 0 },
      pantrySavings: { type: Number, min: 0 },
      pantryAsOf: { type: Date },
    },
    generatedBy: { type: String, enum: MEAL_PLAN_GENERATORS, default: 'manual' },
    status: { type: String, enum: MEAL_PLAN_STATUSES, default: 'draft' },
    settings: {
      type: new Schema(
        {
          householdSize: { type: Number, default: 1, min: 1, max: 12 },
          slots: { type: [String], enum: MEAL_SLOTS, default: ['breakfast', 'lunch', 'dinner'] },
          priority: { type: String, enum: ['savings', 'balanced', 'nutrition'], default: 'balanced' },
          usePantry: { type: Boolean, default: true },
          fastDays: { type: [Number], default: [] },
          constraints: {
            dietType: { type: String, default: 'none' },
            allergens: { type: [String], default: [] },
            dislikes: { type: [String], default: [] },
            maxCookMinutes: { type: Number },
          },
          mode: { type: String, enum: ['optimizer', 'ai'], default: 'optimizer' },
          theme: { type: String, maxlength: 80 },
        },
        { _id: false }
      ),
    },
    optimizer: {
      type: new Schema(
        {
          seed: Number,
          seedNonce: { type: Number, default: 0 },
          engine: { type: String, enum: ['ai', 'rules'], default: 'rules' },
          model: String,
          algorithm: String,
          iterations: Number,
          restarts: Number,
          accepted: Number,
          elapsedMs: Number,
          truncated: { type: Boolean, default: false },
          initialJ: Number,
          finalJ: Number,
          trace: { type: [Number], default: [] },
          t0: Number,
          components: { type: Schema.Types.Mixed },
          aiRationale: { type: String, maxlength: 600 },
          aiTips: { type: [String], default: [] },
        },
        { _id: false }
      ),
    },
  },
  { timestamps: true }
);

mealPlanSchema.index({ user: 1, weekStart: -1 });
mealPlanSchema.index({ user: 1, status: 1, updatedAt: -1 });
// At most ONE active plan per user (activation also demotes the others first, so it never relies on this alone).
mealPlanSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_plan_per_user' });

export const MealPlan = (models.MealPlan as Model<IMealPlan>) || model<IMealPlan>('MealPlan', mealPlanSchema);
