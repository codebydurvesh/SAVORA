import { apiHandler, fail, ok } from '@/lib/api';
import {
  REFRESH_COOKIE,
  clearAuthCookies,
  issueSession,
  safeEqualHex,
  sha256Hex,
  toAuthUser,
  verifyRefreshToken,
} from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security/audit';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/**
 * Refresh-token rotation: the presented refresh token must verify AND match the SHA-256 hash stored on the
 * user; a new access + refresh pair is issued and the stored hash is replaced, so each refresh token works
 * exactly once. A valid-but-stale token (already rotated) is rejected and logged.
 */
export const POST = apiHandler(
  async (req, { ip }) => {
    const token = req.cookies.get(REFRESH_COOKIE)?.value;
    if (!token) return fail(401, 'No refresh token provided');

    const claims = await verifyRefreshToken(token);
    if (!claims || !/^[a-fA-F0-9]{24}$/.test(claims.sub)) {
      const res = fail(401, 'Invalid or expired refresh token');
      clearAuthCookies(res); // garbage / expired token: nothing worth keeping
      return res;
    }

    const user = await User.findById(claims.sub).select('+refreshTokenHash');
    const valid =
      !!user &&
      (user.tokenVersion ?? 0) === claims.tv &&
      !!user.refreshTokenHash &&
      safeEqualHex(sha256Hex(token), user.refreshTokenHash);

    if (!user || !valid) {
      // Do NOT clear cookies here: with two tabs refreshing at once the loser would wipe the winner's new cookies.
      await logSecurityEvent({
        type: 'refresh_token_rejected',
        severity: 'medium',
        ip,
        path: '/api/auth/refresh',
        userAgent: req.headers.get('user-agent') ?? undefined,
        blocked: true,
        details: { userId: claims.sub, reason: user ? 'stale_or_mismatched_token' : 'unknown_user' },
      });
      return fail(401, 'Invalid or expired refresh token');
    }

    const res = ok({ user: toAuthUser(user) }, { message: 'Token refreshed' });
    await issueSession(user, res);
    return res;
  },
  { rateLimit: { key: 'auth:refresh', limit: 30, windowSec: 60 } }
);
