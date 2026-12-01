import mongoose from 'mongoose';
import { deleteImage } from '@/lib/cloudinary';
import { Recipe } from '@/models/Recipe';
import { RefreshSession } from '@/models/RefreshSession';
import { TrustedDevice } from '@/models/TrustedDevice';
import { User } from '@/models/User';

/**
 * Feature models that own per-user data. A serverless instance only has the models it already imported, so the
 * registry is loaded explicitly (every feature model keeps its owner path named `user`; AiUsageLog uses `userId`).
 * Missing modules (feature not built yet) are skipped.
 */
const MODEL_REGISTRY = [
  'PantryItem',
  'MealPlan',
  'ShoppingList',
  'NutritionLog',
  'DietaryScan',
  'ChatSession',
  'RecipeInteraction',
  'SubstitutionFeedback',
  'AiUsageLog',
  'CartEvent',
  'CartSnapshot',
];

/** Collections that are never touched generically (handled explicitly or not user-owned). */
const SKIP_MODELS = new Set(['User', 'Recipe', 'SecurityEvent', 'RateLimit', 'AuthThrottle', 'RefreshSession', 'TrustedDevice', 'AiCache', 'Ingredient']);
const OWNER_PATHS = ['user', 'userId', 'owner'];

async function loadRegistry(): Promise<void> {
  await Promise.all(
    MODEL_REGISTRY.map(async (name) => {
      try {
        await import(`@/models/${name}`);
      } catch {
        /* model does not exist (yet) - nothing to delete */
      }
    })
  );
}

export interface DeleteSummary {
  recipes: number;
  commentsAndLikesPulled: boolean;
  collections: Record<string, number>;
}

/**
 * Removes everything a user owns, then the user. Used by `DELETE /api/auth/me` (and therefore by the attack simulator's
 * clean-up of its `@savora.test` accounts). Order: pull the user's comments/likes from every recipe, delete their
 * recipes (+ Cloudinary images), delete per-user feature data, drop sessions/devices, finally the user document.
 */
export async function deleteUserData(userId: string): Promise<DeleteSummary> {
  const id = new mongoose.Types.ObjectId(userId);
  await loadRegistry();

  await Recipe.updateMany({ $or: [{ 'comments.user': id }, { likes: id }] }, { $pull: { comments: { user: id }, likes: id } });

  const own = await Recipe.find({ author: id }).select('_id image.publicId').lean();
  for (const r of own) {
    if (r.image?.publicId) await deleteImage(r.image.publicId);
  }
  if (own.length) {
    const ids = own.map((r) => r._id);
    await Recipe.deleteMany({ _id: { $in: ids } });
    await User.updateMany({ favorites: { $in: ids } }, { $pull: { favorites: { $in: ids } } });
  }

  const collections: Record<string, number> = {};
  for (const name of mongoose.modelNames()) {
    if (SKIP_MODELS.has(name)) continue;
    const model = mongoose.model(name);
    const path = OWNER_PATHS.find((p) => model.schema.path(p));
    if (!path) continue;
    const instance = model.schema.path(path).instance;
    const filter = { [path]: instance === 'ObjectId' || instance === 'ObjectID' ? id : String(id) };
    const res = await model.deleteMany(filter);
    collections[name] = res.deletedCount ?? 0;
  }

  await Promise.all([RefreshSession.deleteMany({ user: id }), TrustedDevice.deleteMany({ user: id })]);
  await User.deleteOne({ _id: id });
  return { recipes: own.length, commentsAndLikesPulled: true, collections };
}
