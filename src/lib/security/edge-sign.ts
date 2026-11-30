/**
 * HMAC signing with Web Crypto (edge-safe). The Edge middleware cannot touch MongoDB, so a blocked request is
 * REWRITTEN to `/api/security/blocked` (a Node route) carrying a signed description of the block. The route
 * verifies the signature before it logs anything, so clients cannot forge security events.
 */

const enc = new TextEncoder();

function secretBytes(): Uint8Array {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not set');
  return enc.encode(`savora-shield-v1|${secret}`);
}

async function hmacKey(usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', secretBytes() as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function signShield(data: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', await hmacKey('sign'), enc.encode(data)));
}

/** Constant-time verification (crypto.subtle.verify). */
export async function verifyShield(data: string, signatureHex: string): Promise<boolean> {
  const sig = fromHex(signatureHex);
  if (!sig) return false;
  try {
    return await crypto.subtle.verify('HMAC', await hmacKey('verify'), sig as BufferSource, enc.encode(data));
  } catch {
    return false;
  }
}

/** UTF-8 safe base64url of a JSON-serialisable value. */
export function encodeShieldData(value: unknown): string {
  const bytes = enc.encode(JSON.stringify(value));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeShieldData<T>(encoded: string): T | null {
  try {
    const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

export const SHIELD_DATA_HEADER = 'x-shield-data';
export const SHIELD_SIG_HEADER = 'x-shield-sig';
export const BLOCKED_PATH = '/api/security/blocked';

export interface ShieldBlockData {
  ref: string;
  /** event type, e.g. sqli | nosqli | xss | csrf | oversized_payload | middleware_bypass_attempt */
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 403 | 413;
  ip: string;
  method: string;
  path: string;
  ua?: string;
  payload?: string;
  ruleIds?: string[];
  score?: number;
  details?: Record<string, unknown>;
  /** epoch ms */
  ts: number;
}

/** Max accepted age of a signed block description (replay window). */
export const SHIELD_MAX_AGE_MS = 30_000;

export async function signBlock(data: ShieldBlockData): Promise<{ data: string; sig: string }> {
  const encoded = encodeShieldData(data);
  return { data: encoded, sig: await signShield(encoded) };
}

export async function verifyBlock(encoded: string | null, sig: string | null, now = Date.now()): Promise<ShieldBlockData | null> {
  if (!encoded || !sig || encoded.length > 8192) return null;
  if (!(await verifyShield(encoded, sig))) return null;
  const data = decodeShieldData<ShieldBlockData>(encoded);
  if (!data || typeof data.ts !== 'number' || Math.abs(now - data.ts) > SHIELD_MAX_AGE_MS) return null;
  return data;
}
