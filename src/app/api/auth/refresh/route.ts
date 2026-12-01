import type { NextResponse } from 'next/server';
import { apiHandler, fail, ok } from '@/lib/api';
import {
  ACCESS_COOKIE,
  BLOCKED_MESSAGE,
  REFRESH_COOKIE,
  SESSION_HINT_COOKIE,
  accessTtlSec,
  clearAuthCookies,
  refreshTtlSec,
  sha256Hex,
  signAccessToken,
  signRefreshToken,
  toAuthUser,
  verifyRefreshToken,
  setAuthCookies,
} from '@/lib/auth';
import { logSecurityEvent } from '@/lib/security/audit';
import { RefreshSession } from '@/models/RefreshSession';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/** Seconds during which the PREVIOUS refresh token is still accepted (parallel 401s / two tabs must not look like theft). */
function graceMs(): number {
  const n = Number(process.env.REFRESH_GRACE_SEC);
  return (Number.isFinite(n) && n >= 0 ? n : 10) * 1000;
}

/** Access-token-only response (the browser already holds the newer refresh cookie from the request that won the race). */
function setAccessOnly(res: NextResponse, access: string): void {
  const secure = process.env.NODE_ENV === 'production';
  res.cookies.set(ACCESS_COOKIE, access, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: accessTtlSec() });
  res.cookies.set(SESSION_HINT_COOKIE, '1', { httpOnly: false, secure, sameSite: 'lax', path: '/', maxAge: refreshTtlSec() });
}

/**
 * Refresh-token rotation with REUSE DETECTION - a compare-and-swap state machine per session family:
 *   current token  -> rotate atomically (only one concurrent caller wins), issue a new pair
 *   previous token within the grace window -> new access token only, no new refresh token
 *   anything else (an old token replayed after the grace window) -> theft signal: revoke the family,
 *     bump `tokenVersion` (kills every access/refresh token of the user) and log a critical `token_reuse` event.
 * A user blocked by an administrator is refused before any of that (403).
 */
export const POST = apiHandler(
  async (req, { ip, requestId }) => {
    const token = req.cookies.get(REFRESH_COOKIE)?.value;
    if (!token) return fail(401, 'No refresh token provided');

    const claims = await verifyRefreshToken(token);
    if (!claims || !claims.fam || !/^[a-fA-F0-9]{24}$/.test(claims.sub)) {
      const res = fail(401, 'Invalid or expired refresh token');
      clearAuthCookies(res); // garbage / expired / legacy token: nothing worth keeping
      return res;
    }

    const [user, session] = await Promise.all([
      User.findById(claims.sub).select('+refreshTokenHash'),
      RefreshSession.findOne({ familyId: claims.fam, user: claims.sub }),
    ]);
    if (user?.blocked === true) {
      // An administrator blocked this account (which also revoked its sessions): no rotation, no grace-window access token.
      // Cookies are cleared: the account is dead for every tab, so there is no winner of a refresh race to protect.
      const res = fail(403, BLOCKED_MESSAGE);
      clearAuthCookies(res);
      return res;
    }
    if (!user || !session || session.revokedAt || (user.tokenVersion ?? 0) !== claims.tv) {
      // Do NOT clear cookies here: with two tabs refreshing at once the loser would wipe the winner's new cookies.
      return fail(401, 'Invalid or expired refresh token');
    }

    const now = new Date();
    const hash = sha256Hex(token);
    const userAgent = req.headers.get('user-agent') ?? undefined;
    const sub = String(user._id);
    const tv = user.tokenVersion ?? 0;

    if (hash === session.currentHash) {
      const refresh = await signRefreshToken({ sub, tv, fam: claims.fam });
      const newHash = sha256Hex(refresh);
      const won = await RefreshSession.findOneAndUpdate(
        { familyId: claims.fam, currentHash: hash, revokedAt: { $exists: false } },
        { $set: { prevHash: hash, currentHash: newHash, rotatedAt: now, lastUsedAt: now, ip, userAgent: userAgent?.slice(0, 200) } },
        { new: true }
      );
      if (won) {
        await User.updateOne({ _id: user._id }, { $set: { refreshTokenHash: newHash } });
        const access = await signAccessToken({ sub, role: user.role, tv, sid: claims.fam });
        const res = ok({ user: toAuthUser(user) }, { message: 'Token refreshed' });
        setAuthCookies(res, { access, refresh });
        return res;
      }
      // lost the race: somebody rotated first -> fall through to the grace check against fresh state
    }

    const fresh = await RefreshSession.findOne({ familyId: claims.fam });
    const withinGrace =
      !!fresh &&
      !fresh.revokedAt &&
      fresh.prevHash === hash &&
      graceMs() > 0 &&
      now.getTime() - fresh.rotatedAt.getTime() <= graceMs();
    if (withinGrace) {
      const access = await signAccessToken({ sub, role: user.role, tv, sid: claims.fam });
      const res = ok({ user: toAuthUser(user) }, { message: 'Token refreshed' });
      setAccessOnly(res, access);
      return res;
    }

    // REUSE: an already-rotated refresh token came back after the grace window
    await RefreshSession.updateOne({ familyId: claims.fam }, { $set: { revokedAt: now, revokedReason: 'reuse' } });
    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 }, $unset: { refreshTokenHash: 1 } });
    await logSecurityEvent({
      type: 'token_reuse',
      severity: 'critical',
      ip,
      path: '/api/auth/refresh',
      method: 'POST',
      userAgent,
      userId: sub,
      blocked: true,
      requestId,
      details: { familyId: claims.fam.slice(0, 8) },
    });
    const res = fail(401, 'Invalid or expired refresh token');
    clearAuthCookies(res);
    return res;
  },
  { rateLimit: { key: 'auth:refresh', limit: 60, windowSec: 60 } }
);
