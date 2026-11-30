import { apiHandler, ok } from '@/lib/api';
import { REFRESH_COOKIE, clearAuthCookies, verifyRefreshToken } from '@/lib/auth';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/**
 * Logout never requires a valid access token (it may already have expired). If the refresh cookie is valid
 * its stored hash is dropped, so that refresh token can never be used again. Cookies are always cleared.
 */
export const POST = apiHandler(async (req) => {
  const token = req.cookies.get(REFRESH_COOKIE)?.value;
  if (token) {
    const claims = await verifyRefreshToken(token);
    if (claims && /^[a-fA-F0-9]{24}$/.test(claims.sub)) {
      await User.updateOne({ _id: claims.sub }, { $unset: { refreshTokenHash: 1 } });
    }
  }

  const res = ok({}, { message: 'Logged out successfully' });
  clearAuthCookies(res);
  return res;
});
