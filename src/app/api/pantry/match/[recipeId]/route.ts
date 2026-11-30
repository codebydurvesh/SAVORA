import { ApiError, apiHandler, isValidObjectId } from '@/lib/api';
import { matchOne } from '@/features/pantry/server/matchService';

export const runtime = 'nodejs';

/** "You have 4/7 ingredients" for one recipe (the recipe-detail slot). */
export const GET = apiHandler<{ recipeId: string }>(
  async (_req, { user, params }) => {
    if (!isValidObjectId(params.recipeId)) throw new ApiError(400, 'Invalid recipe id');
    return matchOne(user!.id, params.recipeId);
  },
  { auth: 'required', rateLimit: { key: 'pantry:match', limit: 40, windowSec: 60 } }
);
