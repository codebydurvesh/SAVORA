import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '@/lib/auth/constants';
import { verifyAccessToken, verifyRefreshToken } from '@/lib/auth/tokens';
import { SAFE_METHODS, allowedOriginsFromEnv, checkOrigin } from '@/lib/security/csrf';
import {
  BLOCKED_PATH,
  SHIELD_DATA_HEADER,
  SHIELD_SIG_HEADER,
  signBlock,
  type ShieldBlockData,
} from '@/lib/security/edge-sign';
import { applySecurityHeaders, buildCsp, cspHeaderName, cspMode } from '@/lib/security/headers';
import { newEventId, randomNonce } from '@/lib/security/ids';
import { getClientIp } from '@/lib/security/ip';
import { bodyLimitFor } from '@/lib/security/limits';
import { inspectItems, requestItems } from '@/lib/security/waf';

/**
 * SAVORA Shield, edge half (runs before every page and API request).
 *  1. strips every inbound `x-shield-*` header (only this middleware may produce them)
 *  2. `x-middleware-subrequest` (CVE-2025-29927 shape) is never legitimate -> blocked and logged
 *  3. Content-Length cap per path, CSRF Origin / Fetch-Metadata check on mutating `/api` calls
 *  4. WAF-lite over the decoded path, query and a few attacker-controlled headers
 *  5. protected-page gate: a verifiable `savora_at` OR `savora_rt` cookie, else /login?next= (`/security` additionally admin-only)
 *  6. nonce CSP + security headers on every response (including redirects and blocks)
 * The edge cannot reach MongoDB, so a block is a SIGNED rewrite to `/api/security/blocked` (Node), which verifies the
 * signature, stores the event and answers 403/413 with a public reference. Middleware is never the only gate:
 * `apiHandler auth:'admin'`, `shieldGuard` and the admin page re-check on their own.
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
  '/admin',
];

/** Pages only administrators may open (a subset of PROTECTED_PAGES). The `/api/admin/**` routes gate themselves via `apiHandler`. */
const ADMIN_PAGES = ['/security', '/admin'];

function matchesPage(pathname: string, pages: string[]): boolean {
  return pages.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isProtected(pathname: string): boolean {
  return matchesPage(pathname, PROTECTED_PAGES);
}

/** Paths that skip WAF / CSRF / size checks: the block sink itself and browser CSP reports (they legitimately contain code). */
const PASS_THROUGH = new Set([BLOCKED_PATH, '/api/security/csp-report']);

interface SessionState {
  valid: boolean;
  /** a verified ACCESS token is present (role below is trustworthy for a coarse gate; the API re-checks the DB) */
  access: boolean;
  role?: string;
}

async function readSession(req: NextRequest): Promise<SessionState> {
  const at = req.cookies.get(ACCESS_COOKIE)?.value;
  if (at) {
    const claims = await verifyAccessToken(at);
    if (claims) return { valid: true, access: true, role: claims.role };
  }
  const rt = req.cookies.get(REFRESH_COOKIE)?.value;
  if (rt && (await verifyRefreshToken(rt))) return { valid: true, access: false };
  return { valid: false, access: false };
}

interface BlockInfo {
  type: string;
  severity: ShieldBlockData['severity'];
  status: 403 | 413;
  ruleIds?: string[];
  score?: number;
  payload?: string;
  details?: Record<string, unknown>;
}

async function block(
  req: NextRequest,
  ctx: { ip: string; nonce: string; https: boolean },
  info: BlockInfo
): Promise<NextResponse> {
  const headers = new Headers(req.headers);
  stripShieldHeaders(headers);
  try {
    const data: ShieldBlockData = {
      ref: newEventId(),
      type: info.type,
      severity: info.severity,
      status: info.status,
      ip: ctx.ip,
      method: req.method,
      path: `${req.nextUrl.pathname}${req.nextUrl.search}`.slice(0, 300),
      ua: req.headers.get('user-agent')?.slice(0, 200) ?? undefined,
      payload: info.payload?.slice(0, 300),
      ruleIds: info.ruleIds,
      score: info.score,
      details: info.details,
      ts: Date.now(),
    };
    const signed = await signBlock(data);
    headers.set(SHIELD_DATA_HEADER, signed.data);
    headers.set(SHIELD_SIG_HEADER, signed.sig);
    const url = req.nextUrl.clone();
    url.pathname = BLOCKED_PATH;
    url.search = '';
    return applySecurityHeaders(NextResponse.rewrite(url, { request: { headers } }), {
      nonce: ctx.nonce,
      https: ctx.https,
      pathname: BLOCKED_PATH,
    });
  } catch {
    // signing failed (missing secret): still refuse, just without a stored event
    return applySecurityHeaders(
      NextResponse.json({ success: false, message: 'Request blocked by SAVORA Shield' }, { status: info.status }),
      { nonce: ctx.nonce, https: ctx.https }
    );
  }
}

function stripShieldHeaders(headers: Headers): void {
  for (const key of Array.from(headers.keys())) {
    if (key.startsWith('x-shield-') || key === 'x-nonce') headers.delete(key);
  }
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const method = req.method.toUpperCase();
  const https = (req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')).split(',')[0].trim() === 'https';
  const nonce = randomNonce();
  const ip = getClientIp(req.headers);
  const ctx = { ip, nonce, https };

  const reqHeaders = new Headers(req.headers);
  stripShieldHeaders(reqHeaders);
  const passThrough = () => {
    reqHeaders.set('x-nonce', nonce);
    const name = cspHeaderName(cspMode());
    if (name) reqHeaders.set(name, buildCsp({ nonce, https }));
    return applySecurityHeaders(NextResponse.next({ request: { headers: reqHeaders } }), { nonce, https, pathname });
  };

  if (PASS_THROUGH.has(pathname)) return passThrough();

  const isApi = pathname.startsWith('/api/');

  // 2. middleware-bypass header: never sent by real clients
  if (req.headers.has('x-middleware-subrequest')) {
    return block(req, ctx, {
      type: 'middleware_bypass_attempt',
      severity: 'critical',
      status: 403,
      ruleIds: ['CVE-2025-29927'],
      payload: `x-middleware-subrequest: ${req.headers.get('x-middleware-subrequest') ?? ''}`,
    });
  }

  if (isApi && !SAFE_METHODS.has(method)) {
    // 3a. size
    const declared = Number(req.headers.get('content-length'));
    const limit = bodyLimitFor(pathname, method);
    if (Number.isFinite(declared) && declared > limit) {
      return block(req, ctx, {
        type: 'oversized_payload',
        severity: 'medium',
        status: 413,
        payload: `content-length ${declared} > ${limit}`,
        details: { limit, declared, layer: 'middleware' },
      });
    }
    // 3b. CSRF
    const csrf = checkOrigin({
      method,
      origin: req.headers.get('origin'),
      secFetchSite: req.headers.get('sec-fetch-site'),
      host: req.headers.get('host') ?? req.nextUrl.host,
      protocol: https ? 'https' : 'http',
      allowed: allowedOriginsFromEnv(),
    });
    if (!csrf.ok) {
      return block(req, ctx, {
        type: 'csrf',
        severity: 'high',
        status: 403,
        payload: `origin: ${req.headers.get('origin') ?? '-'} sec-fetch-site: ${req.headers.get('sec-fetch-site') ?? '-'}`,
        details: { reason: csrf.reason, layer: 'middleware' },
      });
    }
  }

  // 4. WAF over path + query + headers (skip framework internals: dev overlay requests carry file:// URLs)
  if (!pathname.startsWith('/_next/') && !pathname.startsWith('/__nextjs')) {
    const profile = pathname === '/api/auth' || pathname.startsWith('/api/auth/') ? 'strict' : 'standard';
    const waf = inspectItems(requestItems(pathname, req.nextUrl.searchParams, req.headers), profile);
    const monitoring = process.env.NODE_ENV !== 'production' && process.env.SHIELD_MODE === 'monitor';
    if (waf.blocked && waf.category && !monitoring) {
      return block(req, ctx, {
        type: waf.category,
        severity: 'high',
        status: 403,
        ruleIds: waf.ruleIds,
        score: waf.score,
        payload: waf.snippet,
        details: { layer: 'middleware' },
      });
    }
  }

  // 5. protected pages
  if (isProtected(pathname)) {
    const session = await readSession(req);
    if (!session.valid) {
      const url = req.nextUrl.clone();
      url.pathname = '/login';
      url.search = '';
      url.searchParams.set('next', `${pathname}${search}`);
      return applySecurityHeaders(NextResponse.redirect(url), { nonce, https, pathname });
    }
    // /security and /admin are admin only. A verified access token with another role is turned away here; a request that
    // only has a live refresh cookie passes (its access token merely expired) and the page's AdminGate + the admin APIs decide.
    if (matchesPage(pathname, ADMIN_PAGES) && session.access && session.role !== 'admin') {
      const url = req.nextUrl.clone();
      url.pathname = '/';
      url.search = '';
      return applySecurityHeaders(NextResponse.redirect(url), { nonce, https, pathname });
    }
  }

  return passThrough();
}

export const config = {
  // `images/` = static files from public/images (recipe / ingredient art): nothing to shield, no cookies to check.
  matcher: ['/((?!_next/static|_next/image|images/|favicon.ico|favicon.svg).*)'],
};
