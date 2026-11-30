import { apiHandler, parseQuery } from '@/lib/api';
import { getCoach } from '@/features/nutrition/lib/server/coach-service';
import { coachQuery } from '@/features/nutrition/lib/schemas';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** GET /api/nutrition/coach?end=YYYY-MM-DD - rule-based insights + (when available) an AI-phrased summary. Auth required. */
export const GET = apiHandler(
  async (req, { user }) => {
    const { end } = parseQuery(req, coachQuery);
    return getCoach(user!.id, end);
  },
  { auth: 'required', rateLimit: { key: 'nutrition:coach', limit: 6, windowSec: 60 } }
);
