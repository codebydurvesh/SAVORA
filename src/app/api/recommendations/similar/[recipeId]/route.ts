import { ApiError, apiHandler, isValidObjectId, parseQuery } from '@/lib/api';
import { similarQuerySchema } from '@/features/recommendations/schemas';
import { similarTo } from '@/features/recommendations/lib/recommender';
import { getModel, invalidateModel, loadUserSignals } from '@/features/recommendations/server/loader';
import { Recipe } from '@/models/Recipe';
import type { SimilarResponse } from '@/features/recommendations/types';

export const runtime = 'nodejs';

/** GET /api/recommendations/similar/:recipeId - "More like this" (public; constraints apply when logged in). */
export const GET = apiHandler<{ recipeId: string }>(
  async (req, { params, user }): Promise<SimilarResponse> => {
    if (!isValidObjectId(params.recipeId)) throw new ApiError(400, 'Invalid recipe ID format');
    const { limit } = parseQuery(req, similarQuerySchema);
    const now = Date.now();
    const [cachedModel, signals] = await Promise.all([getModel(now), user ? loadUserSignals(user.id, now) : Promise.resolve(null)]);
    let model = cachedModel;
    if (!model.recipes.has(params.recipeId)) {
      // A recipe created in the last 45 s (or on another serverless instance) is not in this instance's cached model yet.
      // `exists` runs first so random ids cannot force model rebuilds.
      if (!(await Recipe.exists({ _id: params.recipeId }))) throw new ApiError(404, 'Recipe not found');
      invalidateModel();
      model = await getModel(now);
      if (!model.recipes.has(params.recipeId)) throw new ApiError(404, 'Recipe not found');
    }
    return { items: similarTo(model, params.recipeId, signals, { limit, now }), meta: { engine: 'rules' } };
  },
  { auth: 'optional', rateLimit: { key: 'recommendations:read', limit: 60, windowSec: 60 } }
);
