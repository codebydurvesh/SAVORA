import { createHmac } from 'node:crypto';

/** JWT forging helpers for the token attacks. Everything is built locally; no real secret is involved. */

export function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(input: string): Buffer {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export interface ForgedClaims {
  sub: string;
  role?: string;
  tv?: number;
  /** seconds since the epoch */
  exp?: number;
  iat?: number;
  iss?: string;
  aud?: string;
  typ?: string;
  [key: string]: unknown;
}

export function forgedClaims(sub: string, overrides: Partial<ForgedClaims> = {}): ForgedClaims {
  const now = Math.floor(Date.now() / 1000);
  return { sub, role: 'admin', tv: 0, iat: now, exp: now + 900, iss: 'savora', aud: 'savora-web', typ: 'at', ...overrides };
}

/** Unsigned token: `{"alg":"none"}` header, empty signature. */
export function forgeAlgNone(claims: ForgedClaims, headerAlg = 'none'): string {
  return `${b64url(JSON.stringify({ alg: headerAlg, typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}.`;
}

/** Correctly formed HS256 token signed with a GUESSED secret. */
export function signHs256(claims: ForgedClaims, secret: string): string {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const sig = b64url(createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

export function decodeClaims(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const parsed: unknown = JSON.parse(b64urlDecode(parts[1]).toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Replaces claims in a real token's payload and KEEPS the original signature (so the signature no longer matches). */
export function tamperPayload(token: string, patch: Record<string, unknown>): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const claims = decodeClaims(token);
  if (!claims) return null;
  return `${parts[0]}.${b64url(JSON.stringify({ ...claims, ...patch }))}.${parts[2]}`;
}

export const GUESSED_SECRETS: readonly string[] = ['secret', 'savora', 'changeme', 'jwt_secret'];
