import { SignJWT, jwtVerify } from 'jose';
import { accessTtlSec, refreshTtlSec } from './constants';

/**
 * JWT helpers (jose, HS256). Edge-safe: only Web APIs, no Node-only imports.
 * Secrets are read lazily so importing this module never throws at build time.
 */

const ISSUER = 'savora';
const ACCESS_AUD = 'savora:access';
const REFRESH_AUD = 'savora:refresh';

function secretKey(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'): Uint8Array {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return new TextEncoder().encode(value);
}

export interface AccessClaims {
  sub: string;
  role: string;
  tv: number;
}

export interface RefreshClaims {
  sub: string;
  tv: number;
  jti: string;
}

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: claims.role, tv: claims.tv })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(ACCESS_AUD)
    .setIssuedAt(now)
    .setExpirationTime(now + accessTtlSec())
    .sign(secretKey('JWT_ACCESS_SECRET'));
}

export async function signRefreshToken(claims: { sub: string; tv: number }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ tv: claims.tv })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(REFRESH_AUD)
    .setJti(crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + refreshTtlSec())
    .sign(secretKey('JWT_REFRESH_SECRET'));
}

/** Verify an access token. Returns null on ANY failure (bad signature, expired, wrong audience, missing secret). */
export async function verifyAccessToken(token: string): Promise<{ sub: string; role: string; tv: number } | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey('JWT_ACCESS_SECRET'), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: ACCESS_AUD,
    });
    if (typeof payload.sub !== 'string') return null;
    return {
      sub: payload.sub,
      role: typeof payload.role === 'string' ? payload.role : 'user',
      tv: typeof payload.tv === 'number' ? payload.tv : 0,
    };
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
    });
    if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') return null;
    return { sub: payload.sub, tv: typeof payload.tv === 'number' ? payload.tv : 0, jti: payload.jti };
  } catch {
    return null;
  }
}
