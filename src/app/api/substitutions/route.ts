import { apiHandler, parseQuery } from '@/lib/api';
import { suggestQuerySchema } from '@/features/substitutions/lib/schemas';
import { suggestSubstitutes } from '@/features/substitutions/lib/service';

export const runtime = 'nodejs';

/**
 * GET /api/substitutions?ingredient=<name>&recipeId=<id?>   (ARCHITECTURE 8b contract)
 * -> { ingredient, resolved, context, substitutes: [{ name, ratio, notes, score, ... }], excluded, meta }
 * Rules only (never calls the LLM). Optional auth: a logged-in caller gets profile / pantry aware ranking;
 * anonymous callers can pass `allergens=milk,eggs` and `diet=vegan`.
 */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, suggestQuerySchema);
    return suggestSubstitutes({
      ingredient: q.ingredient,
      recipeId: q.recipeId,
      context: q.context,
      reason: q.reason,
      limit: q.limit,
      qty: q.qty,
      hops: q.hops as 1 | 2,
      allergens: q.allergens,
      diet: q.diet,
      useProfile: q.useProfile,
      userId: user?.id ?? null,
    });
  },
  { auth: 'optional', rateLimit: { key: 'subs:read', limit: 60, windowSec: 60 } }
);
