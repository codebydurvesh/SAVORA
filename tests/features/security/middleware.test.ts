import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { config, middleware } from '@/middleware';
import { signAccessToken, signRefreshToken } from '@/lib/auth/tokens';
import { BLOCKED_PATH, SHIELD_DATA_HEADER, SHIELD_SIG_HEADER, verifyBlock } from '@/lib/security/edge-sign';

const ORIGIN = 'http://localhost:3000';
const UID = '507f1f77bcf86cd799439011';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function req(path: string, init: { method?: string; headers?: Record<string, string>; cookie?: string; body?: string } = {}) {
  const headers = new Headers({ 'user-agent': CHROME, host: 'localhost:3000', ...init.headers });
  if (init.cookie) headers.set('cookie', init.cookie);
  return new NextRequest(new URL(path, ORIGIN), { method: init.method ?? 'GET', headers, body: init.body });
}

/** What the Node sink route will receive after the edge rewrote a blocked request. */
async function readBlock(res: Response) {
  const rewritten = res.headers.get('x-middleware-rewrite');
  const data = res.headers.get(`x-middleware-request-${SHIELD_DATA_HEADER}`);
  const sig = res.headers.get(`x-middleware-request-${SHIELD_SIG_HEADER}`);
  return { rewritten, data, sig, block: rewritten ? await verifyBlock(data, sig) : null };
}

const saved = { mode: process.env.SHIELD_MODE, csp: process.env.CSP_MODE };
afterEach(() => {
  if (saved.mode === undefined) delete process.env.SHIELD_MODE;
  else process.env.SHIELD_MODE = saved.mode;
  if (saved.csp === undefined) delete process.env.CSP_MODE;
  else process.env.CSP_MODE = saved.csp;
});

describe('headers and CSP', () => {
  it('every response carries the security headers and a CSP whose nonce is also handed to the app', async () => {
    const res = await middleware(req('/recipes'));
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/]+=*' 'strict-dynamic'/);
    const nonce = /'nonce-([^']+)'/.exec(csp)![1];
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('permissions-policy')).toContain('microphone=(self)');
    expect(res.headers.get('permissions-policy')).toContain('screen-wake-lock=(self)');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
  });

  it('the nonce is fresh for every request', async () => {
    const nonces = new Set<string>();
    for (let i = 0; i < 20; i++) nonces.add(/'nonce-([^']+)'/.exec((await middleware(req('/'))).headers.get('content-security-policy')!)![1]);
    expect(nonces.size).toBe(20);
  });

  it('API responses and redirects carry the headers too; auth APIs are never cached', async () => {
    const api = await middleware(req('/api/auth/me'));
    expect(api.headers.get('cache-control')).toBe('no-store');
    expect(api.headers.get('x-frame-options')).toBe('DENY');
    const redirect = await middleware(req('/account'));
    expect(redirect.status).toBe(307);
    expect(redirect.headers.get('content-security-policy')).toBeTruthy();
  });

  it('CSP_MODE=report-only switches the header name (kill switch) and off removes it', async () => {
    process.env.CSP_MODE = 'report-only';
    const ro = await middleware(req('/'));
    expect(ro.headers.get('content-security-policy')).toBeNull();
    expect(ro.headers.get('content-security-policy-report-only')).toContain("'nonce-");
    process.env.CSP_MODE = 'off';
    const off = await middleware(req('/'));
    expect(off.headers.get('content-security-policy')).toBeNull();
    expect(off.headers.get('content-security-policy-report-only')).toBeNull();
    expect(off.headers.get('x-frame-options')).toBe('DENY'); // the other headers stay
  });

  it('does not touch the streaming assistant route (no body access, passes straight through)', async () => {
    const res = await middleware(req('/api/assistant/chat', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '{"message":"hi"}' }));
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.status).toBe(200);
  });
});

describe('inbound shield headers are never trusted', () => {
  it('strips spoofed x-shield-* and x-nonce headers from the request that reaches the app', async () => {
    const res = await middleware(req('/recipes', { headers: { 'x-shield-sig': 'a'.repeat(64), 'x-shield-data': 'forged', 'x-nonce': 'attacker' } }));
    expect(res.headers.get('x-middleware-request-x-shield-sig')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-shield-data')).toBeNull();
    const nonce = /'nonce-([^']+)'/.exec(res.headers.get('content-security-policy')!)![1];
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(res.headers.get('x-middleware-request-x-nonce')).not.toBe('attacker');
  });

  it('a forged signature on a direct hit of the sink verifies as nothing', async () => {
    expect(await verifyBlock('eyJyZWYiOiJFVlQtQUFBQUFBQUEifQ', 'a'.repeat(64))).toBeNull();
    expect(await verifyBlock(null, null)).toBeNull();
  });
});

describe('blocks are signed rewrites to the Node sink', () => {
  it('x-middleware-subrequest (CVE-2025-29927 shape) is blocked, whatever the value', async () => {
    for (const value of ['middleware', 'src/middleware', 'middleware:middleware:middleware:middleware:middleware']) {
      const res = await middleware(req('/security', { headers: { 'x-middleware-subrequest': value } }));
      const { rewritten, block } = await readBlock(res);
      expect(rewritten, value).toContain(BLOCKED_PATH);
      expect(block).toMatchObject({ type: 'middleware_bypass_attempt', severity: 'critical', status: 403, method: 'GET', path: '/security' });
      expect(block?.ref).toMatch(/^EVT-[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(block?.payload).toContain(value);
    }
  });

  it('forged Origin on a mutating API call is a CSRF block; same origin and GET pass', async () => {
    const evil = await middleware(req('/api/auth/favorites/507f1f77bcf86cd799439011', { method: 'POST', headers: { origin: 'https://evil.example', cookie: 'savora_at=x' } }));
    expect((await readBlock(evil)).block).toMatchObject({ type: 'csrf', severity: 'high', status: 403 });

    const crossSite = await middleware(req('/api/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }));
    expect((await readBlock(crossSite)).block?.type).toBe('csrf');

    const opaque = await middleware(req('/api/auth/logout', { method: 'POST', headers: { origin: 'null' } }));
    expect((await readBlock(opaque)).block?.type).toBe('csrf');

    const same = await middleware(req('/api/auth/logout', { method: 'POST', headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } }));
    expect(same.headers.get('x-middleware-rewrite')).toBeNull();
    const get = await middleware(req('/api/recipes', { headers: { origin: 'https://evil.example' } }));
    expect(get.headers.get('x-middleware-rewrite')).toBeNull();
    const curl = await middleware(req('/api/auth/logout', { method: 'POST' }));
    expect(curl.headers.get('x-middleware-rewrite')).toBeNull(); // not a browser: no Origin, no Fetch-Metadata
  });

  it('an oversized Content-Length is refused with 413 before the body is read', async () => {
    const res = await middleware(req('/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-length': String(2 * 1024 * 1024), 'content-type': 'application/json' } }));
    expect((await readBlock(res)).block).toMatchObject({ type: 'oversized_payload', status: 413 });

    // the cap depends on the path: a recipe upload may be 5 MB, the login body only 4 KB
    const upload = await middleware(req('/api/recipes', { method: 'POST', headers: { origin: ORIGIN, 'content-length': String(5 * 1024 * 1024) } }));
    expect(upload.headers.get('x-middleware-rewrite')).toBeNull();
    const tooBig = await middleware(req('/api/recipes', { method: 'POST', headers: { origin: ORIGIN, 'content-length': String(6 * 1024 * 1024) } }));
    expect((await readBlock(tooBig)).block?.status).toBe(413);
    const small = await middleware(req('/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-length': '120' } }));
    expect(small.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('admin recipe uploads (POST create, PUT edit) get the 5 MB allowance; every other admin / recipe write stays at 100 KB', async () => {
    const id = '507f1f77bcf86cd799439011';
    const send = (method: string, path: string, bytes: number) =>
      middleware(req(path, { method, headers: { origin: ORIGIN, 'content-length': String(bytes) } }));
    const MB5 = 5 * 1024 * 1024;

    for (const [method, path] of [['POST', '/api/admin/recipes'], ['PUT', `/api/admin/recipes/${id}`]] as const) {
      expect((await send(method, path, MB5)).headers.get('x-middleware-rewrite'), `${method} ${path} at 5 MB`).toBeNull();
      expect((await readBlock(await send(method, path, 6 * 1024 * 1024))).block?.status, `${method} ${path} at 6 MB`).toBe(413);
    }
    for (const [method, path] of [
      ['PATCH', `/api/admin/users/${id}`],
      ['DELETE', `/api/admin/recipes/${id}`],
      ['PUT', `/api/recipes/${id}`],
    ] as const) {
      expect((await readBlock(await send(method, path, MB5))).block, `${method} ${path} at 5 MB`).toMatchObject({ type: 'oversized_payload', status: 413 });
    }
  });

  it.each([
    ['/recipes?search=%3Cscript%3Ealert(1)%3C/script%3E', 'xss'],
    ['/api/recipes?category[$ne]=zzz', 'nosqli'],
    ['/api/recipes?search[$regex]=.*', 'nosqli'],
    ['/..%2f..%2f.env.local', 'path_traversal'],
    ['/api/%2e%2e/%2e%2e/.env', 'path_traversal'],
    ['/api/recipes/..%2f..%2fetc%2fpasswd', 'path_traversal'],
    ["/api/recipes?search=1'%20UNION%20SELECT%20username,password%20FROM%20users--", 'sqli'],
    ['/api/auth/login?x=%27%20OR%20%271%27%3D%271%27%20--', 'sqli'],
    ['/api/recipes?__proto__[isAdmin]=1', 'prototype_pollution'],
    ['/api/recipes?search=;cat%20/etc/passwd', 'path_traversal'],
  ])('WAF blocks %s as %s', async (path, type) => {
    const { block, rewritten } = await readBlock(await middleware(req(path)));
    expect(rewritten).toContain(BLOCKED_PATH);
    expect(block?.type).toBe(type);
    expect(block?.status).toBe(403);
    expect(block?.ruleIds?.length).toBeGreaterThan(0);
  });

  it('the WAF also reads attacker-controlled headers (log4shell in the User-Agent)', async () => {
    const res = await middleware(req('/recipes', { headers: { 'user-agent': '${jndi:ldap://127.0.0.1:1389/a}' } }));
    expect((await readBlock(res)).block?.type).toBe('command_injection');
  });

  it('the signed description is bound to the request (method, path, source IP) and expires', async () => {
    const res = await middleware(req('/..%2f.env', { method: 'GET' }));
    const { data, sig, block } = await readBlock(res);
    expect(block).toMatchObject({ method: 'GET', ip: '127.0.0.1' });
    expect(await verifyBlock(data, sig, Date.now() + 120_000)).toBeNull(); // replay after 30 s fails
    expect(await verifyBlock(data!.slice(0, -2) + 'AA', sig)).toBeNull(); // tampered data fails
    expect(await verifyBlock(data, sig!.replace(/.$/, sig!.endsWith('0') ? '1' : '0'))).toBeNull(); // tampered signature fails
  });

  it('SHIELD_MODE=monitor lets the request through (development only), without the middleware logging', async () => {
    process.env.SHIELD_MODE = 'monitor';
    const res = await middleware(req('/recipes?search=%3Cscript%3Ealert(1)%3C/script%3E'));
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('blocked responses still carry the security headers', async () => {
    const res = await middleware(req('/..%2f.env'));
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toBeTruthy();
  });
});

describe('legitimate traffic is never blocked', () => {
  it.each([
    '/',
    '/recipes',
    '/recipes/507f1f77bcf86cd799439011',
    '/recipes?search=dal%20tadka&category=Dinner&page=2',
    '/recipes?search=Select%20the%20ripest%20tomatoes',
    '/discover?mode=chef&ingredients=rice,dal,onion',
    '/substitutions?ingredient=butter&reason=vegan',
    '/api/recipes?ids=507f1f77bcf86cd799439011,507f1f77bcf86cd799439012&limit=20',
    '/api/pantry?status=active',
    '/api/nutrition/log?date=2026-01-01',
    '/recipes?_rsc=1abcd',
    '/login?next=%2Faccount%3Ftab%3Dprofile',
  ])('passes %s', async (path) => {
    const res = await middleware(req(path, { headers: { referer: `${ORIGIN}/recipes?search=dal`, 'sec-fetch-site': 'same-origin' } }));
    expect(res.headers.get('x-middleware-rewrite'), path).toBeNull();
    expect(res.status).toBe(200);
  });

  it('skips the WAF for framework internals (the dev overlay sends file:// URLs)', async () => {
    const res = await middleware(req('/__nextjs_original-stack-frame?isServer=false&file=file%3A%2F%2F%2FE%3A%2Fapp%2Fpage.tsx&methodName=Page'));
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('a normal same-origin POST with the browser headers a login really sends passes', async () => {
    const res = await middleware(
      req('/api/auth/login', {
        method: 'POST',
        headers: { origin: ORIGIN, referer: `${ORIGIN}/login`, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'content-type': 'application/json', 'content-length': '58', 'accept-language': 'en-IN,en;q=0.9' },
      })
    );
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });
});

describe('page gate', () => {
  it('redirects to /login?next= without a session and lets a valid access OR refresh cookie through', async () => {
    const anon = await middleware(req('/pantry?x=1'));
    expect(new URL(anon.headers.get('location')!).searchParams.get('next')).toBe('/pantry?x=1');
    const at = await signAccessToken({ sub: UID, role: 'user', tv: 0 });
    const rt = await signRefreshToken({ sub: UID, tv: 0 });
    expect((await middleware(req('/pantry', { cookie: `savora_at=${at}` }))).headers.get('location')).toBeNull();
    expect((await middleware(req('/pantry', { cookie: `savora_at=expired; savora_rt=${rt}` }))).headers.get('location')).toBeNull();
  });

  it('/security is for admins: a verified non-admin access token is sent home, an admin gets in', async () => {
    const user = await signAccessToken({ sub: UID, role: 'user', tv: 0 });
    const admin = await signAccessToken({ sub: UID, role: 'admin', tv: 0 });
    const turnedAway = await middleware(req('/security', { cookie: `savora_at=${user}` }));
    expect(turnedAway.status).toBe(307);
    expect(new URL(turnedAway.headers.get('location')!).pathname).toBe('/');
    expect((await middleware(req('/security', { cookie: `savora_at=${admin}` }))).headers.get('location')).toBeNull();
  });

  it('an admin whose access token merely expired (refresh cookie still valid) is NOT bounced; AdminGate + the admin APIs decide', async () => {
    const rt = await signRefreshToken({ sub: UID, tv: 0 });
    const res = await middleware(req('/security', { cookie: `savora_rt=${rt}` }));
    expect(res.headers.get('location')).toBeNull();
    expect(res.status).toBe(200);
  });

  it('forged access tokens do not open protected pages', async () => {
    expect((await middleware(req('/security', { cookie: 'savora_at=eyJhbGciOiJub25lIn0.eyJyb2xlIjoiYWRtaW4ifQ.' }))).status).toBe(307);
    expect((await middleware(req('/admin', { cookie: 'savora_at=eyJhbGciOiJub25lIn0.eyJyb2xlIjoiYWRtaW4ifQ.' }))).status).toBe(307);
  });
});

describe('admin panel page gate (/admin behaves exactly like /security)', () => {
  it('anonymous visitors are sent to /login with the admin path (and tab) in `next`', async () => {
    const res = await middleware(req('/admin?tab=users'));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/admin?tab=users');
  });

  it('a verified non-admin access token is sent home, from /admin and any sub-path; an admin gets in', async () => {
    const user = await signAccessToken({ sub: UID, role: 'user', tv: 0 });
    const admin = await signAccessToken({ sub: UID, role: 'admin', tv: 0 });
    for (const path of ['/admin', '/admin?tab=cart', '/admin/users']) {
      const turnedAway = await middleware(req(path, { cookie: `savora_at=${user}` }));
      expect(turnedAway.status, path).toBe(307);
      expect(new URL(turnedAway.headers.get('location')!).pathname, path).toBe('/');
      expect((await middleware(req(path, { cookie: `savora_at=${admin}` }))).headers.get('location'), path).toBeNull();
    }
  });

  it('an admin whose access token merely expired (refresh cookie still valid) is not bounced; AdminGate + the admin APIs decide', async () => {
    const rt = await signRefreshToken({ sub: UID, tv: 0 });
    const res = await middleware(req('/admin', { cookie: `savora_at=expired; savora_rt=${rt}` }));
    expect(res.headers.get('location')).toBeNull();
    expect(res.status).toBe(200);
  });

  it('the page gate adds nothing to /api/admin: those routes are not redirected by the edge', async () => {
    const res = await middleware(req('/api/admin/users?status=blocked&page=2'));
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
  });
});

describe('static files under /images', () => {
  it('are outside the matcher, so the shield never runs for them', () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test('/images/ingredients/tomato.jpg')).toBe(false);
    expect(re.test('/images-gallery')).toBe(true);
  });
});
