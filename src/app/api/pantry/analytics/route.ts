import { apiHandler, parseQuery } from '@/lib/api';
import { analyticsQuery } from '@/features/pantry/schemas';
import { getAnalytics } from '@/features/pantry/server/analyticsService';

export const runtime = 'nodejs';

export const GET = apiHandler(async (req, { user }) => getAnalytics(user!.id, parseQuery(req, analyticsQuery).weeks), {
  auth: 'required',
  rateLimit: { key: 'pantry:analytics', limit: 30, windowSec: 60 },
});
