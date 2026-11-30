import { apiHandler, parseBody } from '@/lib/api';
import { transformBodySchema } from '@/features/substitutions/lib/schemas';
import { planForRequest } from '@/features/substitutions/lib/variants';

export const runtime = 'nodejs';

/**
 * POST /api/substitutions/transform  { recipeId, goals?, picks?, calorieTargetPct?, useProfile? }
 * Preview only (nothing is saved). Rules only. Optional auth: a logged-in caller's allergens, diet and pantry are respected.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, transformBodySchema);
    const { plan } = await planForRequest(body, user?.id ?? null);
    return plan.dto;
  },
  { auth: 'optional', rateLimit: { key: 'subs:transform', limit: 30, windowSec: 60 } }
);
