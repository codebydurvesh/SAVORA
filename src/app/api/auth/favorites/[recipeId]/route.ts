import { ApiError, apiHandler, isValidObjectId, ok } from '@/lib/api';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/** Toggle a recipe in the current user's favorites. */
export const POST = apiHandler<{ recipeId: string }>(
  async (_req, { params, user }) => {
    const { recipeId } = params;
    if (!isValidObjectId(recipeId)) throw new ApiError(400, 'Invalid recipe ID format');

    const exists = await Recipe.exists({ _id: recipeId });
    if (!exists) throw new ApiError(404, 'Recipe not found');

    const current = await User.findById(user!.id).select('favorites').lean();
    if (!current) throw new ApiError(401, 'Authentication required');

    const isFavorite = (current.favorites ?? []).some((f) => String(f) === recipeId);
    const updated = await User.findByIdAndUpdate(
      user!.id,
      isFavorite ? { $pull: { favorites: recipeId } } : { $addToSet: { favorites: recipeId } },
      { new: true }
    )
      .select('favorites')
      .lean();

    return ok(
      { favorites: (updated?.favorites ?? []).map((f) => String(f)) },
      { message: isFavorite ? 'Removed from favorites' : 'Added to favorites' }
    );
  },
  { auth: 'required', rateLimit: { key: 'auth:favorites', limit: 60, windowSec: 60 } }
);
