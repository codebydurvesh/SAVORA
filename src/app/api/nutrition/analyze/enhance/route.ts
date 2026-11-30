import { ApiError, apiHandler, parseBody } from '@/lib/api';
import { parseTextEntries, type Entry } from '@/features/nutrition/lib/analyzer';
import { enhanceEntries, loadRecipeEntries } from '@/features/nutrition/lib/server/analysis-service';
import { enhanceBody } from '@/features/nutrition/lib/schemas';
import type { RecipeSummary } from '@/features/nutrition/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/nutrition/analyze/enhance - rules first, then AI estimates for the lines the food database does not know.
 * Auth required + rate limited (protects the free Groq quota). Falls back to the rules result when AI is unavailable.
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, enhanceBody);
    let entries: Entry[];
    let servings: number;
    let category: string | undefined;
    let recipe: RecipeSummary | undefined;

    if (body.source === 'text') {
      entries = parseTextEntries(body.text);
      servings = body.servings;
      category = body.category;
    } else {
      const loaded = await loadRecipeEntries(body.recipeId);
      entries = loaded.entries;
      servings = body.servings ?? loaded.summary.servings;
      category = loaded.category;
      recipe = loaded.summary;
    }
    if (entries.length === 0) throw new ApiError(400, 'No ingredients found');

    const analysis = await enhanceEntries(entries, { servings, category, userId: user!.id, ip, path: req.nextUrl.pathname });
    return recipe ? { ...analysis, recipe } : analysis;
  },
  { auth: 'required', rateLimit: { key: 'nutrition:ai', limit: 8, windowSec: 60 } }
);
