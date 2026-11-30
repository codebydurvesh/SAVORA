import { afterEach, describe, expect, it } from 'vitest';
import { getClientIp, trustedProxyHops } from '@/lib/security/ip';

const h = (obj: Record<string, string>) => ({ get: (n: string) => obj[n.toLowerCase()] ?? null });

describe('getClientIp', () => {
  const saved = { hops: process.env.TRUSTED_PROXY_HOPS, vercel: process.env.VERCEL };
  afterEach(() => {
    if (saved.hops === undefined) delete process.env.TRUSTED_PROXY_HOPS;
    else process.env.TRUSTED_PROXY_HOPS = saved.hops;
    if (saved.vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = saved.vercel;
  });

  it('hops=0 ignores every forwarding header (nobody can pick their own bucket)', () => {
    expect(getClientIp(h({ 'x-forwarded-for': '1.2.3.4' }), { hops: 0 })).toBe('127.0.0.1');
    expect(getClientIp(h({ 'x-real-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8, 9.9.9.9' }), { hops: 0 })).toBe('127.0.0.1');
    expect(getClientIp(h({}), { hops: 0 })).toBe('127.0.0.1');
  });

  it('hops=1 takes the rightmost entry (what the trusted proxy appended), ignoring client-supplied hops on the left', () => {
    expect(getClientIp(h({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }), { hops: 1 })).toBe('203.0.113.9');
    expect(getClientIp(h({ 'x-forwarded-for': '203.0.113.9' }), { hops: 1 })).toBe('203.0.113.9');
    expect(getClientIp(h({ 'x-forwarded-for': 'spoofed-1, spoofed-2, 198.51.100.4' }), { hops: 1 })).toBe('198.51.100.4');
  });

  it('hops=2 takes the second entry from the right', () => {
    expect(getClientIp(h({ 'x-forwarded-for': '9.9.9.9, 203.0.113.9, 10.0.0.1' }), { hops: 2 })).toBe('203.0.113.9');
    // fewer entries than hops: the leftmost one
    expect(getClientIp(h({ 'x-forwarded-for': '203.0.113.9' }), { hops: 3 })).toBe('203.0.113.9');
  });

  it('falls back to x-real-ip, then loopback, and rejects garbage', () => {
    expect(getClientIp(h({ 'x-real-ip': '198.51.100.7' }), { hops: 1 })).toBe('198.51.100.7');
    expect(getClientIp(h({}), { hops: 1 })).toBe('127.0.0.1');
    expect(getClientIp(h({ 'x-forwarded-for': '<script>alert(1)</script>' }), { hops: 1 })).toBe('127.0.0.1');
    expect(getClientIp(h({ 'x-forwarded-for': "1.2.3.4'; DROP TABLE" }), { hops: 1 })).toBe('127.0.0.1');
  });

  it('normalises IPv6 loopback and IPv4-mapped addresses', () => {
    expect(getClientIp(h({ 'x-forwarded-for': '::1' }), { hops: 1 })).toBe('127.0.0.1');
    expect(getClientIp(h({ 'x-forwarded-for': '::ffff:203.0.113.5' }), { hops: 1 })).toBe('203.0.113.5');
    expect(getClientIp(h({ 'x-forwarded-for': '2001:db8::1' }), { hops: 1 })).toBe('2001:db8::1');
  });

  it('TRUSTED_PROXY_HOPS overrides; unset means 1 on Vercel and 0 elsewhere', () => {
    delete process.env.TRUSTED_PROXY_HOPS;
    delete process.env.VERCEL;
    expect(trustedProxyHops()).toBe(0);
    process.env.VERCEL = '1';
    expect(trustedProxyHops()).toBe(1);
    process.env.TRUSTED_PROXY_HOPS = '2';
    expect(trustedProxyHops()).toBe(2);
    process.env.TRUSTED_PROXY_HOPS = 'banana';
    expect(trustedProxyHops()).toBe(1); // invalid -> falls back to the platform default
    process.env.TRUSTED_PROXY_HOPS = '';
    expect(trustedProxyHops()).toBe(1);
  });
});
