import type { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, accessTtlSec, refreshTtlSec } from './constants';

const isProd = () => process.env.NODE_ENV === 'production';

/** Sets the httpOnly access (Lax) and refresh (Strict) cookies on a response. */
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
}
