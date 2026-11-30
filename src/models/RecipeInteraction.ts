import { Schema, model, models, type Model, type Types } from 'mongoose';

import {
  INTERACTION_SOURCES,
  INTERACTION_TYPES,
  type InteractionSource,
  type InteractionType,
} from '@/features/recommendations/types';

export { INTERACTION_SOURCES, INTERACTION_TYPES };
export type { InteractionSource, InteractionType };

/** Retention of implicit-feedback rows (keeps the Atlas free tier small). */
export const INTERACTION_TTL_SECONDS = 180 * 24 * 60 * 60;

/**
 * One implicit-feedback event (view / like / save / cook / dismiss) used by the recommender.
 * Owned by the recommendations feature. `user` is NOT populated anywhere; seed personas use bare ObjectIds.
 */
export interface IRecipeInteraction {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  recipe: Types.ObjectId;
  type: InteractionType;
  source: InteractionSource;
  dwellMs?: number;
  /** race-safe dedupe bucket (views: 30 min, like/save/dismiss: per day, cook: 6 h); absent for seed rows */
  dedupeKey?: string;
  createdAt: Date;
}

const recipeInteractionSchema = new Schema<IRecipeInteraction>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recipe: { type: Schema.Types.ObjectId, ref: 'Recipe', required: true },
    type: { type: String, enum: INTERACTION_TYPES, required: true },
    source: { type: String, enum: INTERACTION_SOURCES, default: 'detail' },
    dwellMs: { type: Number, min: 0, max: 600_000 },
    dedupeKey: { type: String, maxlength: 40 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

recipeInteractionSchema.index({ user: 1, createdAt: -1 });
recipeInteractionSchema.index({ recipe: 1, type: 1, createdAt: -1 });
// A repeated event inside the same bucket hits E11000, which the logger swallows.
recipeInteractionSchema.index(
  { user: 1, recipe: 1, type: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } }
);
// Old rows expire on their own.
recipeInteractionSchema.index({ createdAt: 1 }, { expireAfterSeconds: INTERACTION_TTL_SECONDS });

export const RecipeInteraction =
  (models.RecipeInteraction as Model<IRecipeInteraction>) ||
  model<IRecipeInteraction>('RecipeInteraction', recipeInteractionSchema);
