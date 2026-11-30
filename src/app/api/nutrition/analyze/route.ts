import { apiHandler, parseBody } from '@/lib/api';
import { analyzeText } from '@/features/nutrition/lib/analyzer';
import { analyzeBody } from '@/features/nutrition/lib/schemas';

export const runtime = 'nodejs';

/** POST /api/nutrition/analyze - rules-only analysis of a pasted ingredient list. Public. NEVER calls the AI. */
export const POST = apiHandler(
  async (req) => {
    const body = await parseBody(req, analyzeBody);
    return analyzeText(body.text, body.servings, body.category);
  },
  { rateLimit: { key: 'nutrition:analyze', limit: 40, windowSec: 60 } }
);
