import { apiHandler, parseQuery } from '@/lib/api';
import { cartAnalyticsQuerySchema, getCartAnalytics } from '@/features/admin/server/cart-analytics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/admin/cart-analytics?days=7|30|90 - popular cart items, daily trends and cart values (admin only). */
export const GET = apiHandler(
  async (req) => {
    const { days } = parseQuery(req, cartAnalyticsQuerySchema);
    return getCartAnalytics(days);
  },
  { auth: 'admin', rateLimit: { key: 'admin:cart-analytics', limit: 30, windowSec: 60 } }
);
