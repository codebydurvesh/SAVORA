import { apiHandler, ok } from '@/lib/api';
import { REFRESH_COOKIE, clearAuthCookies, sha256Hex, verifyRefreshToken } from '@/lib/auth';
import { RefreshSession } from '@/models/RefreshSession';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/**
 * Logout never requires a valid access token (it may already have expired). When the refresh cookie is valid its
 * session family is revoked: the refresh token can never be used again AND the access token that carries the same
 * family id (`sid`) stops working immediately, not 15 minutes later. Cookies are always cleared. Other devices stay signed in.
 */
export const POST = apiHandler(
  async (req) => {
    const token = req.cookies.get(REFRESH_COOKIE)?.value;
    if (token) {
      const claims = await verifyRefreshToken(token);
      if (claims && claims.fam && /^[a-fA-F0-9]{24}$/.test(claims.sub)) {
        await RefreshSession.updateOne(
          { familyId: claims.fam, user: claims.sub, revokedAt: { $exists: false } },
          { $set: { revokedAt: new Date(), revokedReason: 'logout' } }
        );
        await User.updateOne({ _id: claims.sub, refreshTokenHash: sha256Hex(token) }, { $unset: { refreshTokenHash: 1 } });
      }
    }

    const res = ok({}, { message: 'Logged out successfully' });
    clearAuthCookies(res);
    return res;
  },
  { rateLimit: { key: 'auth:logout', limit: 30, windowSec: 60 } }
);
