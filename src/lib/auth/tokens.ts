import { SignJWT, errors, jwtVerify } from 'jose';
import { accessTtlSec, refreshTtlSec } from './constants';

/**
 * JWT helpers (jose, HS256 pinned). Edge-safe: only Web APIs, no Node-only imports.
 * Secrets are read lazily so importing this module never throws at build time. In production they must be
 * at least 32 characters and distinct (a short/shared secret defeats token integrity).
 *
 * Access token  : aud `savora:access`,  claims role + tv (+ optional sid = refresh family, so logout kills it at once)
 * Refresh token : aud `savora:refresh`, claims tv + jti + fam (family id, checked against RefreshSession)
 * Distinct secrets AND audiences: a refresh token can never be replayed as an access token or vice versa.
 */

const ISSUER = 'savora';
const ACCESS_AUD = 'savora:access';
const REFRESH_AUD = 'savora:refresh';
const CLOCK_TOLERANCE_SEC = 5;

function secretKey(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'): Uint8Array {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  if (process.env.NODE_ENV === 'production') {
    const a = process.env.JWT_ACCESS_SECRET ?? '';
    const r = process.env.JWT_REFRESH_SECRET ?? '';
    if (value.length < 32) throw new Error(`${name} must be at least 32 characters in production`);
    if (a === r) throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different');
  }
  return new TextEncoder().encode(value);
}

export interface AccessClaims {
  sub: string;
  role: string;
  tv: number;
  /** refresh-session family id (optional; tokens without it skip the session-revocation check) */
  sid?: string;
}

export interface RefreshClaims {
  sub: string;
  tv: number;
  jti: string;
  /** refresh-session family id (absent on legacy tokens, which the refresh route rejects) */
  fam?: string;
}

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = { role: claims.role, tv: claims.tv };
  if (claims.sid) payload.sid = claims.sid;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(ACCESS_AUD)
    .setIssuedAt(now)
    .setExpirationTime(now + accessTtlSec())
    .sign(secretKey('JWT_ACCESS_SECRET'));
}

export async function signRefreshToken(claims: { sub: string; tv: number; fam?: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = { tv: claims.tv };
  if (claims.fam) payload.fam = claims.fam;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(REFRESH_AUD)
    .setJti(crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + refreshTtlSec())
    .sign(secretKey('JWT_REFRESH_SECRET'));
}

export type TokenFailure = 'expired' | 'forged' | 'malformed';

export type AccessVerification =
  | { ok: true; claims: { sub: string; role: string; tv: number; sid?: string } }
  | { ok: false; reason: TokenFailure };

/** Why a token was rejected: `expired` is normal, `forged` (bad signature / algorithm / claims) is an attack signal. */
export async function inspectAccessToken(token: string): Promise<AccessVerification> {
  if (token.split('.').length !== 3) return { ok: false, reason: 'malformed' };
  try {
    const { payload } = await jwtVerify(token, secretKey('JWT_ACCESS_SECRET'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: ACCESS_AUD,
      clockTolerance: CLOCK_TOLERANCE_SEC,
    });
    if (typeof payload.sub !== 'string') return { ok: false, reason: 'forged' };
    return {
      ok: true,
      claims: {
        sub: payload.sub,
        role: typeof payload.role === 'string' ? payload.role : 'user',
        tv: typeof payload.tv === 'number' ? payload.tv : 0,
        sid: typeof payload.sid === 'string' ? payload.sid : undefined,
      },
    };
  } catch (err) {
    if (err instanceof errors.JWTExpired) return { ok: false, reason: 'expired' };
    if (err instanceof errors.JWSInvalid || err instanceof errors.JWTInvalid) return { ok: false, reason: 'malformed' };
    return { ok: false, reason: 'forged' };
  }
}

/** Verify an access token. Returns null on ANY failure (bad signature, expired, wrong audience, missing secret). */
export async function verifyAccessToken(token: string): Promise<{ sub: string; role: string; tv: number; sid?: string } | null> {
  try {
    const res = await inspectAccessToken(token);
    return res.ok ? res.claims : null;
  } catch {
    return null;
  }
}

/** Verify a refresh token. Returns null on ANY failure. */
export async function verifyRefreshToken(token: string): Promise<RefreshClaims | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey('JWT_REFRESH_SECRET'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: REFRESH_AUD,
      clockTolerance: CLOCK_TOLERANCE_SEC,
    });
    if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') return null;
    return {
      sub: payload.sub,
      tv: typeof payload.tv === 'number' ? payload.tv : 0,
      jti: payload.jti,
      fam: typeof payload.fam === 'string' ? payload.fam : undefined,
    };
  } catch {
    return null;
  }
}
