import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EventDTO } from '@/lib/security/stats';

// The shared vitest config compiles JSX with the classic runtime (tsconfig has "jsx": "preserve"), which needs a global
// React. The components are therefore imported AFTER it is set.
let EventDetails: typeof import('@/features/security/components/LiveFeed').EventDetails;
let ShieldNotice: typeof import('@/features/security/components/ShieldNotice').default;
let PasswordStrength: typeof import('@/features/security/components/PasswordStrength').default;
let Honeypot: typeof import('@/features/security/components/Honeypot').default;

beforeAll(async () => {
  (globalThis as unknown as { React: typeof React }).React = React;
  EventDetails = (await import('@/features/security/components/LiveFeed')).EventDetails;
  ShieldNotice = (await import('@/features/security/components/ShieldNotice')).default;
  PasswordStrength = (await import('@/features/security/components/PasswordStrength')).default;
  Honeypot = (await import('@/features/security/components/Honeypot')).default;
});

const base: EventDTO = {
  _id: '1',
  eventId: 'EVT-ABCDEFGH',
  type: 'xss',
  label: 'Cross-site scripting',
  severity: 'high',
  owasp: 'A03',
  blocked: true,
  ip: '203.0.113.9',
  path: '/api/auth/register',
  method: 'POST',
  ruleIds: ['XSS-01'],
  createdAt: new Date().toISOString(),
};

describe('second-order XSS: attacker-controlled strings in the Security Center are plain text', () => {
  const hostile = '<img src=x onerror=alert(document.cookie)><script>alert(1)</script>';

  it('payload, path, user agent, masked e-mail and details are escaped by React', () => {
    const html = renderToStaticMarkup(
      createElement(EventDetails, {
        event: {
          ...base,
          payload: hostile,
          path: `/recipes?q=${hostile}`,
          userAgent: `<svg onload=alert(1)>`,
          emailMasked: '<b>x</b>***@evil.example',
          details: { note: hostile },
        },
      })
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('&lt;img src=x onerror=alert(document.cookie)&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('shows the reference, OWASP category and outcome', () => {
    const html = renderToStaticMarkup(createElement(EventDetails, { event: base }));
    expect(html).toContain('EVT-ABCDEFGH');
    expect(html).toContain('A03 - Injection');
    expect(html).toContain('Blocked');
  });
});

describe('login / signup building blocks', () => {
  it('the shield notice shows the public reference and never any detection detail', () => {
    const html = renderToStaticMarkup(
      createElement(ShieldNotice, { error: { message: 'Request blocked by SAVORA Shield (ref EVT-8F3K2A9Q)', status: 403, ref: 'EVT-8F3K2A9Q' } })
    );
    expect(html).toContain('data-testid="auth-error"');
    expect(html).toContain('data-kind="shield"');
    expect(html).toContain('data-ref="EVT-8F3K2A9Q"');
    expect(html).toContain('Request blocked by SAVORA Shield (ref EVT-8F3K2A9Q)');
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/SQLI|NOSQL|XSS-|rule|score/i);
  });

  it('a 429 renders the lock notice with the countdown; other errors are plain', () => {
    const locked = renderToStaticMarkup(createElement(ShieldNotice, { error: { message: 'Too many sign-in attempts. Try again in 30s.', status: 429, retryAfterSec: 30 } }));
    expect(locked).toContain('data-kind="locked"');
    expect(locked).toContain('try again in 30 seconds');
    const plain = renderToStaticMarkup(createElement(ShieldNotice, { error: { message: 'Invalid email or password', status: 401 } }));
    expect(plain).toContain('data-kind="error"');
    expect(plain).toContain('Invalid email or password');
    expect(renderToStaticMarkup(createElement(ShieldNotice, { error: null }))).toBe('');
  });

  it('error messages are escaped too', () => {
    const html = renderToStaticMarkup(createElement(ShieldNotice, { error: { message: '<img src=x onerror=alert(1)>', status: 400 } }));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('the honeypot field is invisible to people and assistive tech but named `website`', () => {
    const html = renderToStaticMarkup(createElement(Honeypot, { value: '', onChange: () => undefined }));
    expect(html).toContain('name="website"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('autoComplete="off"');
    expect(html).not.toContain('style='); // Tailwind classes only: works under the CSP
  });

  it('the strength meter reflects the policy', () => {
    const weak = renderToStaticMarkup(createElement(PasswordStrength, { password: 'password123' }));
    expect(weak).toContain('Very weak');
    const strong = renderToStaticMarkup(createElement(PasswordStrength, { password: 'Zq4KfP9xLm2VbN7r!9', name: 'Asha Rao', email: 'asha@example.com' }));
    expect(strong).toMatch(/Strong|Good/);
    expect(strong).toContain('Not a common password');
  });
});
