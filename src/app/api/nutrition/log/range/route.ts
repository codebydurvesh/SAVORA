import { apiHandler, parseQuery } from '@/lib/api';
import { rangeView } from '@/features/nutrition/lib/server/log-service';
import { rangeQuery } from '@/features/nutrition/lib/schemas';

export const runtime = 'nodejs';

/** GET /api/nutrition/log/range?days=7|30|90&end=YYYY-MM-DD - zero-filled daily totals + stats for the trend charts. */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, rangeQuery);
    return rangeView(user!.id, q.end, Number(q.days));
  },
  { auth: 'required', rateLimit: { key: 'nutrition:log', limit: 60, windowSec: 60 } }
);
