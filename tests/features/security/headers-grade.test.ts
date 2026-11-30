import { describe, expect, it } from 'vitest';
import { gradeHeaders } from '@/features/security/lib/headers-grade';
import { buildCsp, staticSecurityHeaders } from '@/lib/security/headers';

const prodHeaders = (): Record<string, string> => ({
  ...staticSecurityHeaders({ https: true, pathname: '/' }),
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Content-Security-Policy': buildCsp({ nonce: 'abc', dev: false, https: true }),
});

const status = (g: ReturnType<typeof gradeHeaders>, id: string) => g.checks.find((c) => c.id === id)?.status;

describe('gradeHeaders', () => {
  it('a production response over HTTPS grades A with every check passing', () => {
    const g = gradeHeaders(prodHeaders(), { https: true });
    expect(g.grade).toBe('A');
    expect(g.score).toBe(100);
    expect(g.checks.every((c) => c.status === 'pass')).toBe(true);
  });

  it('is case-insensitive about header names', () => {
    const upper = Object.fromEntries(Object.entries(prodHeaders()).map(([k, v]) => [k.toUpperCase(), v]));
    expect(gradeHeaders(upper, { https: true }).grade).toBe('A');
  });

  it('a bare response grades F', () => {
    const g = gradeHeaders({}, { https: true });
    expect(g.grade).toBe('F');
    expect(g.checks.filter((c) => c.status === 'fail').length).toBeGreaterThanOrEqual(7);
  });

  it('development: unsafe-eval is a warning (not a failure) and HSTS is not applicable over http', () => {
    const headers = { ...staticSecurityHeaders({ pathname: '/' }), 'Content-Security-Policy': buildCsp({ nonce: 'abc', dev: true }) };
    delete (headers as Record<string, string>)['Strict-Transport-Security'];
    const g = gradeHeaders(headers, { https: false, dev: true });
    expect(status(g, 'csp-script')).toBe('warn');
    expect(status(g, 'hsts')).toBe('na');
    expect(g.grade).toMatch(/^[AB]$/);
    // the same CSP in a production build is a failure
    expect(status(gradeHeaders(headers, { https: false, dev: false }), 'csp-script')).toBe('fail');
  });

  it("flags 'unsafe-inline' scripts, a missing nonce, report-only CSP and weak frame protection", () => {
    const base = prodHeaders();
    const inline = gradeHeaders({ ...base, 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'" }, { https: true });
    expect(status(inline, 'csp-script')).toBe('fail');
    const reportOnly = { ...base };
    reportOnly['Content-Security-Policy-Report-Only'] = reportOnly['Content-Security-Policy'];
    delete reportOnly['Content-Security-Policy'];
    expect(status(gradeHeaders(reportOnly, { https: true }), 'csp')).toBe('warn');
    expect(status(gradeHeaders({ ...base, 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "script-src 'nonce-x'" }, { https: true }), 'framing')).toBe('warn');
    const noFraming = { ...base, 'Content-Security-Policy': "script-src 'nonce-x' 'strict-dynamic'" };
    delete (noFraming as Record<string, string>)['X-Frame-Options'];
    expect(status(gradeHeaders(noFraming, { https: true }), 'framing')).toBe('fail');
  });

  it('flags a weak HSTS max-age, a leaked X-Powered-By and a missing nosniff', () => {
    const base = prodHeaders();
    expect(status(gradeHeaders({ ...base, 'Strict-Transport-Security': 'max-age=60' }, { https: true }), 'hsts')).toBe('warn');
    const noHsts = { ...base };
    delete (noHsts as Record<string, string>)['Strict-Transport-Security'];
    expect(status(gradeHeaders(noHsts, { https: true }), 'hsts')).toBe('fail');
    expect(status(gradeHeaders({ ...base, 'X-Powered-By': 'Next.js' }, { https: true }), 'powered-by')).toBe('fail');
    expect(status(gradeHeaders({ ...base, 'X-Content-Type-Options': '' }, { https: true }), 'nosniff')).toBe('fail');
  });

  it('null / undefined header values are ignored', () => {
    const g = gradeHeaders({ ...prodHeaders(), 'X-Powered-By': null, Server: undefined }, { https: true });
    expect(g.grade).toBe('A');
  });
});
