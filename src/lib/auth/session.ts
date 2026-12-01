import type { NextRequest } from 'next/server';
import { connectDB } from '@/lib/db/connect';
import { User } from '@/models/User';
import { RefreshSession } from '@/models/RefreshSession';
import type { SessionUser } from '@/lib/api/types';
import { logSecurityEvent } from '@/lib/security/audit';
import { getClientIp } from '@/lib/security/ip';
import { ACCESS_COOKIE } from './constants';
import { inspectAccessToken } from './tokens';

/** Access token from `Authorization: Bearer <token>` (tests / API clients) or the `savora_at` cookie. */
export function extractAccessToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization');
  if (header && /^Bearer\s+/i.test(header)) {
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }
  return req.cookies.get(ACCESS_COOKIE)?.value || null;
}

/**
 * Resolves the authenticated user for a request (or null).
 *  - the token must verify (HS256 pinned, issuer, audience, expiry)
 *  - its `tv` must equal the user's current tokenVersion (password change / "log out everywhere" / token-reuse revoke it)
 *  - when it carries a `sid`, that refresh family must not be revoked (single logout kills the access token at once)
 *  - a blocked account (admin action) never resolves, even with a token that is otherwise valid
 *  - the role always comes from the database, never from the token
 * A token with a bad signature / algorithm / claims (not a mere expiry) is logged as `jwt_forged`.
 */
export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  const token = extractAccessToken(req);
  if (!token) return null;

  const result = await inspectAccessToken(token);
  if (!result.ok) {
    if (result.reason === 'forged') {
      void logSecurityEvent({
        type: 'jwt_forged',
        severity: 'high',
        ip: getClientIp(req.headers),
        path: new URL(req.url).pathname,
        method: req.method,
        userAgent: req.headers.get('user-agent') ?? undefined,
        payload: token.slice(0, 120),
        blocked: true,
      });
    }
    return null;
  }
  const claims = result.claims;
  if (!/^[a-fA-F0-9]{24}$/.test(claims.sub)) return null;

  await connectDB();
  const [user, session] = await Promise.all([
    User.findById(claims.sub).select('name email role tokenVersion blocked').lean(),
    claims.sid ? RefreshSession.findOne({ familyId: claims.sid }).select('revokedAt user').lean() : Promise.resolve(null),
  ]);
  if (!user) return null;
  // an administrator blocked this account: every access token dies at once, whatever its remaining lifetime
  if (user.blocked === true) return null;
  if ((user.tokenVersion ?? 0) !== claims.tv) return null;
  if (claims.sid && (!session || session.revokedAt || String(session.user) !== String(user._id))) return null;

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role === 'admin' ? 'admin' : 'user',
  };
}
