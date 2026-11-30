import { afterEach, describe, expect, it } from 'vitest';
import { IMG_HOSTS, applySecurityHeaders, buildCsp, cspHeaderName, cspMode, staticSecurityHeaders } from '@/lib/security/headers';
import { randomNonce } from '@/lib/security/ids';

const directive = (csp: string, name: string) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `) || s === name);

describe('CSP', () => {
  afterEach(() => {
    delete process.env.CSP_MODE;
  });

  it('production: nonce + strict-dynamic, no unsafe-inline / unsafe-eval in script-src', () => {
    const csp = buildCsp({ nonce: 'abc123==', dev: false, https: true });
    const script = directive(csp, 'script-src')!;
    expect(script).toContain("'nonce-abc123=='");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain('unsafe-inline');
    expect(script).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain('report-uri /api/security/csp-report');
  });

  it('development adds unsafe-eval and websockets, and never upgrade-insecure-requests', () => {
    const csp = buildCsp({ nonce: 'n', dev: true, https: true });
    expect(directive(csp, 'script-src')).toContain("'unsafe-eval'");
    expect(directive(csp, 'connect-src')).toContain('ws://localhost:*');
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('upgrade-insecure-requests only for https production traffic (it would break http://localhost)', () => {
    expect(buildCsp({ nonce: 'n', dev: false, https: true })).toContain('upgrade-insecure-requests');
    expect(buildCsp({ nonce: 'n', dev: false, https: false })).not.toContain('upgrade-insecure-requests');
  });

  it('img-src covers every host the seed data and uploads use', () => {
    const img = directive(buildCsp({ nonce: 'n', dev: false }), 'img-src')!;
    for (const host of ['res.cloudinary.com', 'images.pexels.com', 'media.istockphoto.com', 'images.unsplash.com']) {
      expect(img).toContain(`https://${host}`);
      expect(IMG_HOSTS).toContain(`https://${host}`);
    }
    expect(img).toContain('data:');
    expect(img).toContain('blob:');
  });

  it('keeps connect-src and media-src tight (voice recording uses blob:)', () => {
    const csp = buildCsp({ nonce: 'n', dev: false });
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self'");
    expect(directive(csp, 'media-src')).toBe("media-src 'self' blob:");
  });

  it('nonces are unique, base64 and long enough', () => {
    const nonces = new Set(Array.from({ length: 50 }, () => randomNonce()));
    expect(nonces.size).toBe(50);
    for (const n of nonces) expect(n).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it('CSP_MODE switches between enforce, report-only and off (the kill switch)', () => {
    expect(cspMode()).toBe('enforce');
    expect(cspHeaderName(cspMode())).toBe('Content-Security-Policy');
    process.env.CSP_MODE = 'report-only';
    expect(cspHeaderName(cspMode())).toBe('Content-Security-Policy-Report-Only');
    process.env.CSP_MODE = 'off';
    expect(cspHeaderName(cspMode())).toBeNull();
    process.env.CSP_MODE = 'garbage';
    expect(cspMode()).toBe('enforce');
  });
});

describe('static security headers', () => {
  it('sets the full set and keeps microphone + wake lock for the cooking assistant', () => {
    const h = staticSecurityHeaders({ pathname: '/' });
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Cross-Origin-Opener-Policy']).toBe('same-origin');
    expect(h['Cross-Origin-Resource-Policy']).toBe('same-origin');
    const pp = h['Permissions-Policy'];
    for (const part of ['camera=()', 'geolocation=()', 'microphone=(self)', 'screen-wake-lock=(self)']) expect(pp).toContain(part);
  });

  it('auth and security API responses are never cached', () => {
    expect(staticSecurityHeaders({ pathname: '/api/auth/login' })['Cache-Control']).toBe('no-store');
    expect(staticSecurityHeaders({ pathname: '/api/security/events' })['Cache-Control']).toBe('no-store');
    expect(staticSecurityHeaders({ pathname: '/recipes' })['Cache-Control']).toBeUndefined();
  });

  it('applySecurityHeaders puts the CSP and the static set on a response', () => {
    const res = applySecurityHeaders(new Response('x'), { nonce: 'zzz', https: false, pathname: '/' });
    expect(res.headers.get('content-security-policy')).toContain("'nonce-zzz'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });
});
