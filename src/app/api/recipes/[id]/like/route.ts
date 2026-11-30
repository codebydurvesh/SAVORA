import { ApiError, apiHandler, isValidObjectId, ok } from '@/lib/api';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

/** POST /api/recipes/:id/like - toggles the current user's like. */
export const POST = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    const { id } = params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid recipe ID format');

    const recipe = await Recipe.findById(id).select('likes').lean();
    if (!recipe) throw new ApiError(404, 'Recipe not found');

    const likedBefore = (recipe.likes ?? []).some((l) => String(l) === user!.id);
    const updated = await Recipe.findByIdAndUpdate(
      id,
      likedBefore ? { $pull: { likes: user!.id } } : { $addToSet: { likes: user!.id } },
      { new: true }
    )
      .select('likes')
      .lean();

    const isLiked = !likedBefore;
    return ok(
      { likeCount: updated?.likes?.length ?? 0, isLiked },
      { message: isLiked ? 'Recipe liked' : 'Recipe unliked' }
    );
  },
  { auth: 'required', rateLimit: { key: 'recipes:like', limit: 60, windowSec: 60 } }
);
