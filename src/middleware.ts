import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '@/lib/auth/constants';
import { verifyAccessToken, verifyRefreshToken } from '@/lib/auth/tokens';

/**
 * Baseline (CONV) - SEC hardens this later.
 *  1. Page protection: protected pages require a verifiable `savora_at` OR `savora_rt` cookie
 *     (an expired access token is fine while the refresh cookie is valid - the client refreshes on its first 401).
 *     Role checks (e.g. /security) happen in the page / API.
 *  2. Basic security headers on every response.
 */
const PROTECTED_PAGES = [
  '/account',
  '/favorites',
  '/recipes/create',
  '/pantry',
  '/shopping-list',
  '/dietary',
  '/meal-planner',
  '/security',
];

function isProtected(pathname: string): boolean {
  return PROTECTED_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

async function hasValidSession(req: NextRequest): Promise<boolean> {
  const at = req.cookies.get(ACCESS_COOKIE)?.value;
  if (at && (await verifyAccessToken(at))) return true;
  const rt = req.cookies.get(REFRESH_COOKIE)?.value;
  if (rt && (await verifyRefreshToken(rt))) return true;
  return false;
}

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // microphone: cooking-assistant voice input; screen-wake-lock: keep the screen on while cooking.
  res.headers.set(
    'Permissions-Policy',
    'camera=(), geolocation=(), microphone=(self), screen-wake-lock=(self)'
  );
  res.headers.set('X-DNS-Prefetch-Control', 'off');
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (process.env.NODE_ENV === 'production') {
    res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  return res;
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (isProtected(pathname) && !(await hasValidSession(req))) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    url.searchParams.set('next', `${pathname}${search}`);
    return applySecurityHeaders(NextResponse.redirect(url));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|favicon.svg).*)'],
};
