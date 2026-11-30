import { describe, expect, it } from 'vitest';
import { checkOrigin, type CsrfInput } from '@/lib/security/csrf';

const base: CsrfInput = {
  method: 'POST',
  origin: null,
  secFetchSite: null,
  host: 'localhost:3000',
  protocol: 'http',
  allowed: ['http://localhost:3000'],
};
const check = (over: Partial<CsrfInput>) => checkOrigin({ ...base, ...over });

describe('checkOrigin (CSRF)', () => {
  it('safe methods always pass', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
      expect(check({ method, origin: 'https://evil.example', secFetchSite: 'cross-site' }).ok).toBe(true);
    }
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s from the same origin passes', (method) => {
    expect(check({ method, origin: 'http://localhost:3000', secFetchSite: 'same-origin' }).ok).toBe(true);
  });

  it('a mutating request with a foreign Origin is rejected', () => {
    for (const origin of ['https://evil.example', 'http://localhost:3001', 'http://localhost.evil.com', 'https://localhost:3000', 'http://127.0.0.1:3000']) {
      const r = check({ origin });
      expect(r.ok, origin).toBe(false);
      expect(r.reason).toBe('origin_mismatch');
    }
  });

  it('Origin: null (sandboxed iframe, data: URL) is rejected', () => {
    expect(check({ origin: 'null' })).toEqual({ ok: false, reason: 'opaque_origin' });
    expect(check({ origin: 'not a url' }).ok).toBe(false);
  });

  it('the allow-list (NEXT_PUBLIC_APP_URL / ALLOWED_ORIGINS) is honoured', () => {
    expect(check({ origin: 'https://savora.vercel.app', host: 'internal-host', allowed: ['https://savora.vercel.app'] }).ok).toBe(true);
    expect(check({ origin: 'https://savora.vercel.app/', host: 'internal-host', allowed: ['https://savora.vercel.app/some/path'] }).ok).toBe(true);
    expect(check({ origin: 'https://other.vercel.app', host: 'internal-host', allowed: ['https://savora.vercel.app'] }).ok).toBe(false);
  });

  it('without an Origin header the Fetch-Metadata decides', () => {
    expect(check({ secFetchSite: 'cross-site' })).toEqual({ ok: false, reason: 'sec_fetch_site_cross-site' });
    expect(check({ secFetchSite: 'same-site' })).toEqual({ ok: false, reason: 'sec_fetch_site_same-site' });
    expect(check({ secFetchSite: 'same-origin' }).ok).toBe(true);
    expect(check({ secFetchSite: 'none' }).ok).toBe(true);
  });

  it('a client that sends neither header (curl, tests, the simulator) is not a browser and passes', () => {
    expect(check({}).ok).toBe(true);
  });

  it('the https production origin is derived from Host + protocol', () => {
    const prod = { host: 'savora.vercel.app', protocol: 'https', allowed: [] as string[] };
    expect(check({ ...prod, origin: 'https://savora.vercel.app' }).ok).toBe(true);
    expect(check({ ...prod, origin: 'http://savora.vercel.app' }).ok).toBe(false); // scheme must match too
  });

  it('a missing Host header never widens access', () => {
    expect(check({ host: null, allowed: [], origin: 'http://localhost:3000' }).ok).toBe(false);
  });
});
