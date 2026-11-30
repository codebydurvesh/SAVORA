import { apiHandler, parseBody } from '@/lib/api';
import { explainBodySchema } from '@/features/recommendations/schemas';
import { runExplain } from '@/features/recommendations/server/explain';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** POST /api/recommendations/explain - one batched, cached AI sentence per top pick (templates when AI is down). */
export const POST = apiHandler(
  async (req, { user }) => {
    const { recipeIds } = await parseBody(req, explainBodySchema);
    return runExplain(user!.id, recipeIds);
  },
  { auth: 'required', rateLimit: { key: 'recommendations:explain', limit: 10, windowSec: 60 } }
);
