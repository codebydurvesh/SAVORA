import { Schema, model, models, type Model, type Types } from 'mongoose';
import type { Nutrients } from '@/lib/food/types';

/**
 * One food-log entry. `date` is the user's LOCAL calendar day as 'YYYY-MM-DD' (serverless runs in UTC, so the
 * server never derives a day from a Date). `basis` is a snapshot (per 1 serving, or per 100 g when portion.unit
 * is 'g') so history survives recipe edits; `nutrients` is the denormalised total used by the aggregations.
 */
export interface INutritionLog {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  date: string;
  meal: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  source: 'recipe' | 'food' | 'custom';
  name: string;
  recipe?: Types.ObjectId;
  foodId?: string;
  portion: { amount: number; unit: 'serving' | 'g' };
  basis: Nutrients;
  nutrients: Nutrients;
  coverage?: number;
  loggedAt: Date;
  /** true for demo entries created by the seed (so a re-seed never deletes real entries) */
  seed?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const nutrientFields = {
  calories: { type: Number, default: 0 },
  protein: { type: Number, default: 0 },
  carbs: { type: Number, default: 0 },
  fat: { type: Number, default: 0 },
  fiber: { type: Number, default: 0 },
  sugar: { type: Number, default: 0 },
  sodium: { type: Number, default: 0 },
  saturatedFat: { type: Number, default: 0 },
  cholesterol: { type: Number, default: 0 },
};
const nutrientsSchema = new Schema(nutrientFields, { _id: false });

const nutritionLogSchema = new Schema<INutritionLog>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    meal: { type: String, enum: ['breakfast', 'lunch', 'dinner', 'snack'], required: true },
    source: { type: String, enum: ['recipe', 'food', 'custom'], required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    recipe: { type: Schema.Types.ObjectId, ref: 'Recipe' },
    foodId: { type: String, trim: true, maxlength: 60 },
    portion: {
      amount: { type: Number, required: true, min: 0 },
      unit: { type: String, enum: ['serving', 'g'], required: true },
    },
    basis: { type: nutrientsSchema, required: true },
    nutrients: { type: nutrientsSchema, required: true },
    coverage: { type: Number, min: 0, max: 1 },
    loggedAt: { type: Date, default: Date.now },
    seed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

nutritionLogSchema.index({ user: 1, date: 1 });
nutritionLogSchema.index({ user: 1, loggedAt: -1 });

export const NutritionLog = (models.NutritionLog as Model<INutritionLog>) || model<INutritionLog>('NutritionLog', nutritionLogSchema);
