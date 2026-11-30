import { apiHandler, ok } from '@/lib/api';
import { clearAuthCookies } from '@/lib/auth';
import { RefreshSession } from '@/models/RefreshSession';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/**
 * "Sign out everywhere": bumping `tokenVersion` invalidates every outstanding access AND refresh token at once
 * (they carry `tv`), and all refresh families are marked revoked. Trusted-device records survive on purpose, so the
 * owner's browsers are still recognised by smart lockout when they sign in again.
 */
export const POST = apiHandler(
  async (_req, { user }) => {
    await User.updateOne({ _id: user!.id }, { $inc: { tokenVersion: 1 }, $unset: { refreshTokenHash: 1 } });
    await RefreshSession.updateMany(
      { user: user!.id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date(), revokedReason: 'logout_all' } }
    );
    const res = ok({}, { message: 'Signed out on all devices' });
    clearAuthCookies(res);
    return res;
  },
  { auth: 'required', rateLimit: { key: 'auth:logoutall', limit: 5, windowSec: 600 } }
);
