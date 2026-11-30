import { ApiError, apiHandler, isValidObjectId, parseQuery } from '@/lib/api';
import { recipeQuerySchema } from '@/features/substitutions/lib/schemas';
import { suggestForRecipe } from '@/features/substitutions/lib/service';

export const runtime = 'nodejs';

/**
 * GET /api/substitutions/recipe/:id - top swaps for EVERY ingredient of a recipe in one request
 * (one profile, pantry and vote query in total). Powers the swap popovers on the recipe page.
 */
export const GET = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(400, 'Invalid recipe id');
    const q = parseQuery(req, recipeQuerySchema);
    const result = await suggestForRecipe(params.id, { limit: q.limit, useProfile: q.useProfile, userId: user?.id ?? null });
    if (!result) throw new ApiError(404, 'Recipe not found');
    return result;
  },
  { auth: 'optional', rateLimit: { key: 'subs:recipe', limit: 30, windowSec: 60 } }
);
