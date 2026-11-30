import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

/** bcryptjs cost: 12 in production, cheap in tests. */
function rounds(): number {
  if (process.env.BCRYPT_ROUNDS) return Math.max(4, Number(process.env.BCRYPT_ROUNDS) || 12);
  return process.env.NODE_ENV === 'test' ? 4 : 12;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, rounds());
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/** Burn roughly the same time as a real comparison (used when the account does not exist). */
export async function fakePasswordCheck(plain: string): Promise<void> {
  dummyHash ??= hashPassword('savora-timing-equalizer');
  await verifyPassword(plain, await dummyHash);
}

/** SHA-256 hex digest - used to store refresh tokens at rest. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb);
}
