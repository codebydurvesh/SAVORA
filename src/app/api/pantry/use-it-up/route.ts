import { apiHandler, parseQuery } from '@/lib/api';
import { useItUpQuery } from '@/features/pantry/schemas';
import { useItUp } from '@/features/pantry/server/matchService';

export const runtime = 'nodejs';

/** Recipes ranked by urgency-weighted rescue of expiring food (deterministic, no AI). */
export const GET = apiHandler(async (req, { user }) => useItUp(user!.id, parseQuery(req, useItUpQuery)), {
  auth: 'required',
  rateLimit: { key: 'pantry:match', limit: 40, windowSec: 60 },
});
