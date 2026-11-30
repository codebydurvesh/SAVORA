import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { middleware } from '@/middleware';
import { signAccessToken, signRefreshToken } from '@/lib/auth/tokens';

function req(path: string, cookie?: string) {
  return new NextRequest(new URL(path, 'http://localhost:3000'), cookie ? { headers: { cookie } } : undefined);
}

describe('middleware page protection', () => {
  it.each(['/account', '/favorites', '/recipes/create', '/pantry', '/shopping-list', '/dietary', '/security', '/meal-planner'])(
    'redirects anonymous visitors of %s to /login?next=',
    async (path) => {
      const res = await middleware(req(path));
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get('location')!);
      expect(location.pathname).toBe('/login');
      expect(location.searchParams.get('next')).toBe(path);
    }
  );

  it('keeps the query string in `next`', async () => {
    const res = await middleware(req('/account?tab=profile'));
    expect(new URL(res.headers.get('location')!).searchParams.get('next')).toBe('/account?tab=profile');
  });

  it('lets public pages through', async () => {
    for (const path of ['/', '/recipes', '/recipes/507f1f77bcf86cd799439011', '/login', '/cart', '/shopping', '/api/health']) {
      const res = await middleware(req(path));
      expect(res.headers.get('location'), path).toBeNull();
    }
  });

  it('allows a valid access token OR a valid refresh token', async () => {
    const at = await signAccessToken({ sub: '507f1f77bcf86cd799439011', role: 'user', tv: 0 });
    const rt = await signRefreshToken({ sub: '507f1f77bcf86cd799439011', tv: 0 });
    expect((await middleware(req('/account', `savora_at=${at}`))).headers.get('location')).toBeNull();
    expect((await middleware(req('/account', `savora_at=expired.or.bad; savora_rt=${rt}`))).headers.get('location')).toBeNull();
  });

  it('rejects forged tokens, and an access token presented as a refresh token', async () => {
    const at = await signAccessToken({ sub: '507f1f77bcf86cd799439011', role: 'admin', tv: 0 });
    expect((await middleware(req('/security', 'savora_at=forged.jwt.value'))).status).toBe(307);
    expect((await middleware(req('/security', `savora_rt=${at}`))).status).toBe(307);
  });

  it('sets the baseline security headers (incl. microphone + wake-lock for the cooking assistant)', async () => {
    const res = await middleware(req('/'));
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    const pp = res.headers.get('permissions-policy')!;
    expect(pp).toContain('microphone=(self)');
    expect(pp).toContain('screen-wake-lock=(self)');
    expect(pp).toContain('camera=()');
    expect(pp).toContain('geolocation=()');
  });

  it('also sets the headers on redirects', async () => {
    const res = await middleware(req('/account'));
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
