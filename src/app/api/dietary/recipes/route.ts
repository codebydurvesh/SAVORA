import { z } from 'zod';
import { apiHandler, parseQuery } from '@/lib/api';
import { DIET_IDS } from '@/lib/food/types';
import { RECIPE_CATEGORIES } from '@/lib/constants';
import { listSafeRecipes, loadProfile } from '@/features/dietary/server/queries';

export const runtime = 'nodejs';

const flag = z
  .enum(['1', 'true', '0', 'false'])
  .optional()
  .transform((v) => v === '1' || v === 'true');

const Query = z.object({
  mode: z.enum(['safe', 'all']).default('safe'),
  category: z.enum(RECIPE_CATEGORIES).optional(),
  search: z.string().trim().max(60).optional(),
  sort: z.enum(['newest', 'safety']).default('newest'),
  minScore: z.coerce.number().min(0).max(100).optional(),
  /** what-if diet (not saved) */
  diet: z.enum(['none', ...DIET_IDS] as const).optional(),
  strictIntolerances: flag,
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(24).default(12),
});

/**
 * GET /api/dietary/recipes - the "Safe for me" browser. mode=safe pushes allergens / diet / dislikes into the Mongo query
 * and re-verifies each returned recipe with the live engine; mode=all scores up to 200 recipes and sorts in memory.
 */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, Query);
    const profile = await loadProfile(user!.id);
    return listSafeRecipes(profile, { ...q, sort: q.mode === 'safe' ? 'newest' : q.sort });
  },
  { auth: 'required', rateLimit: { key: 'dietary:recipes', limit: 60, windowSec: 60 } }
);
