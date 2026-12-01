import { apiHandler, ApiError, parseBody } from '@/lib/api';
import { cartTrackSchema, recordCartTrack } from '@/features/admin/server/cart-track';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/cart/track - the storefront reports what the signed-in user added / removed / bought plus the whole current
 * cart (stored as the cart snapshot). Prices are never taken from the body. Any signed-in user; rate limited per user.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    if (!user) throw new ApiError(401, 'Authentication required'); // unreachable with auth: 'required', keeps the type narrow
    const body = await parseBody(req, cartTrackSchema);
    return recordCartTrack(user.id, body);
  },
  { auth: 'required', rateLimit: { key: 'cart:track', limit: 60, windowSec: 60 } }
);
