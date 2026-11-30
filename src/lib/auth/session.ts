import type { NextRequest } from 'next/server';
import { connectDB } from '@/lib/db/connect';
import { User } from '@/models/User';
import type { SessionUser } from '@/lib/api/types';
import { ACCESS_COOKIE } from './constants';
import { verifyAccessToken } from './tokens';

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
 * The token must verify AND its `tv` must match the user's current tokenVersion (so password changes /
 * "log out everywhere" invalidate outstanding access tokens).
 */
export async function getSessionUser(req: NextRequest): Promise<SessionUser | null> {
  const token = extractAccessToken(req);
  if (!token) return null;

  const claims = await verifyAccessToken(token);
  if (!claims || !/^[a-fA-F0-9]{24}$/.test(claims.sub)) return null;

  await connectDB();
  const user = await User.findById(claims.sub).select('name email role tokenVersion').lean();
  if (!user) return null;
  if ((user.tokenVersion ?? 0) !== claims.tv) return null;

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role === 'admin' ? 'admin' : 'user',
  };
}
