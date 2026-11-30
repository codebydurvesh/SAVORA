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
  servings: number;
  /** INR for `servings` servings. */
  estimatedCost: number;
  nutrition: Nutrients;
}

export interface IPlanDay {
  _id?: Types.ObjectId;
  date: Date;
  /** 0-6, counted from `weekStart`. */
  dayIndex: number;
  meals: IPlannedMeal[];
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
  totals: { cost: number; nutrition: Nutrients };
  generatedBy: MealPlanGenerator;
  status: MealPlanStatus;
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
});

const planDaySchema = new Schema<IPlanDay>({
  date: { type: Date, required: true },
  dayIndex: { type: Number, required: true, min: 0, max: 6 },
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
    },
    generatedBy: { type: String, enum: MEAL_PLAN_GENERATORS, default: 'manual' },
    status: { type: String, enum: MEAL_PLAN_STATUSES, default: 'draft' },
  },
  { timestamps: true }
);

mealPlanSchema.index({ user: 1, weekStart: -1 });
mealPlanSchema.index({ user: 1, status: 1, updatedAt: -1 });

export const MealPlan = (models.MealPlan as Model<IMealPlan>) || model<IMealPlan>('MealPlan', mealPlanSchema);
