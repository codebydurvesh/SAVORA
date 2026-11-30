import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

/** bcryptjs cost: `BCRYPT_COST` (or legacy `BCRYPT_ROUNDS`), default 12 in production and 4 in tests. */
export function bcryptRounds(): number {
  const raw = process.env.BCRYPT_COST ?? process.env.BCRYPT_ROUNDS;
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n)) return Math.min(15, Math.max(4, Math.round(n)));
  }
  return process.env.NODE_ENV === 'test' ? 4 : 12;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, bcryptRounds());
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

/** A real bcrypt hash of a throw-away secret, computed once per instance with the SAME cost as real accounts. */
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(`savora-timing-equalizer-${Math.random().toString(36).slice(2)}`);
  return dummyHash;
}

/**
 * Burn the same time as a real comparison (used when the account does not exist), so response time never reveals
 * whether an e-mail is registered. Always performs exactly one bcrypt compare.
 */
export async function fakePasswordCheck(plain: string): Promise<void> {
  await verifyPassword(plain, await getDummyHash());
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
