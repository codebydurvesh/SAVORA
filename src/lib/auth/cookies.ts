import type { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, SESSION_HINT_COOKIE, accessTtlSec, refreshTtlSec } from './constants';

const isProd = () => process.env.NODE_ENV === 'production';

/**
 * Sets the httpOnly access (Lax) and refresh (Strict) cookies on a response, plus `savora_session=1`: a NON-httpOnly,
 * non-secret hint that tells the browser "a session probably exists". The client uses it to skip `/auth/me` and
 * `/auth/refresh` for guests (otherwise every guest page load burned a 401 and the refresh rate limit).
 * It carries no credential: forging it only makes the client ask the server, which still checks the real cookies.
 */
export function setAuthCookies(res: NextResponse, tokens: { access: string; refresh: string }): void {
  res.cookies.set(ACCESS_COOKIE, tokens.access, {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax',
    path: '/',
    maxAge: accessTtlSec(),
  });
  res.cookies.set(REFRESH_COOKIE, tokens.refresh, {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'strict',
    path: '/',
    maxAge: refreshTtlSec(),
  });
  res.cookies.set(SESSION_HINT_COOKIE, '1', {
    httpOnly: false,
    secure: isProd(),
    sameSite: 'lax',
    path: '/',
    maxAge: refreshTtlSec(),
  });
}

export function clearAuthCookies(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, '', {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  res.cookies.set(REFRESH_COOKIE, '', {
    httpOnly: true,
    secure: isProd(),
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
  res.cookies.set(SESSION_HINT_COOKIE, '', {
    httpOnly: false,
    secure: isProd(),
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
