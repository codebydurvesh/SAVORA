import { ApiError, apiHandler, isValidObjectId, parseQuery } from '@/lib/api';
import { analyzeRecipeById } from '@/features/nutrition/lib/server/analysis-service';
import { recipeQuery } from '@/features/nutrition/lib/schemas';

export const runtime = 'nodejs';

/** GET /api/nutrition/recipe/:id?servings= - rules analysis recomputed from the recipe's ingredient lines. Public. */
export const GET = apiHandler<{ id: string }>(
  async (req, { params }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(400, 'Invalid recipe ID format');
    const q = parseQuery(req, recipeQuery);
    return analyzeRecipeById(params.id, q.servings);
  },
  { rateLimit: { key: 'nutrition:recipe', limit: 60, windowSec: 60 } }
);
