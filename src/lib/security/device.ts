import { createHash, randomBytes } from 'node:crypto';
import type { NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { TrustedDevice } from '@/models/TrustedDevice';

/**
 * Trusted-device cookie (`savora_did`): a random 32-byte token set at login/registration, only its SHA-256 is stored.
 * Smart lockout treats a request that presents a valid device cookie FOR THAT ACCOUNT as "familiar": the attacker's
 * failed attempts (different IP or no cookie) can never lock the real owner out of their own browser.
 * Path is `/api/auth` - only login/register/delete need it, so it is never sent anywhere else.
 */
export const DEVICE_COOKIE = 'savora_did';
const DEVICE_TTL_SEC = 30 * 24 * 3600;
const MAX_DEVICES_PER_USER = 5;
const TOKEN_RE = /^[0-9a-f]{64}$/;

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isDeviceToken(token: string | null | undefined): token is string {
  return typeof token === 'string' && TOKEN_RE.test(token);
}

/** The user a device cookie belongs to (or null when unknown / expired). */
export async function findTrustedDevice(token: string | null | undefined): Promise<{ userId: string; tokenHash: string } | null> {
  if (!isDeviceToken(token)) return null;
  const tokenHash = hashDeviceToken(token);
  const doc = await TrustedDevice.findOne({ tokenHash, expireAt: { $gt: new Date() } }).select('user').lean();
  return doc ? { userId: String(doc.user), tokenHash } : null;
}

/**
 * Registers (or refreshes) the browser as trusted for `userId`. Returns the token to put in the cookie
 * (the existing one when it was already valid for this user, otherwise a freshly generated one).
 */
export async function trustDevice(
  userId: string,
  ctx: { ip?: string; userAgent?: string; existingToken?: string | null }
): Promise<{ token: string; issued: boolean }> {
  const now = new Date();
  const expireAt = new Date(now.getTime() + DEVICE_TTL_SEC * 1000);
  const uid = new Types.ObjectId(userId);

  if (isDeviceToken(ctx.existingToken)) {
    const res = await TrustedDevice.updateOne(
      { tokenHash: hashDeviceToken(ctx.existingToken), user: uid },
      { $set: { lastSeenAt: now, expireAt, ip: ctx.ip } }
    );
    if (res.matchedCount > 0) return { token: ctx.existingToken, issued: false };
  }

  const token = randomBytes(32).toString('hex');
  await TrustedDevice.create({
    user: uid,
    tokenHash: hashDeviceToken(token),
    firstSeenAt: now,
    lastSeenAt: now,
    ip: ctx.ip,
    userAgent: ctx.userAgent?.slice(0, 200),
    expireAt,
  });

  // keep the newest MAX_DEVICES_PER_USER
  const extra = await TrustedDevice.find({ user: uid }).sort({ lastSeenAt: -1 }).skip(MAX_DEVICES_PER_USER).select('_id').lean();
  if (extra.length) await TrustedDevice.deleteMany({ _id: { $in: extra.map((d) => d._id) } });
  return { token, issued: true };
}

export function setDeviceCookie(res: NextResponse, token: string): void {
  res.cookies.set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: DEVICE_TTL_SEC,
  });
}

/** Remove every trusted device of a user (password change / delete account). */
export async function forgetDevices(userId: string): Promise<void> {
  await TrustedDevice.deleteMany({ user: new Types.ObjectId(userId) });
}
