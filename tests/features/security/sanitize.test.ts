import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { escapeRegex as apiEscapeRegex } from '@/lib/api';
import { escapeHtml, escapeRegex, hasPollutionKeys, jsonDepth, maskEmail, readBodyLimited, safeNext, stripControl, truncate } from '@/lib/security/sanitize';

describe('escapeRegex', () => {
  it('is a single implementation re-exported by @/lib/api', () => {
    expect(apiEscapeRegex).toBe(escapeRegex);
  });

  it('neutralises every regex metacharacter (no ReDoS / regex injection through search)', () => {
    const nasty = '(a+)+$ .*? [x] {1,} ^|\\';
    const rx = new RegExp(escapeRegex(nasty));
    expect(rx.test(`prefix ${nasty} suffix`)).toBe(true);
    expect(new RegExp(escapeRegex('.*')).test('anything')).toBe(false);
    const started = performance.now();
    new RegExp(escapeRegex('(a+)+$')).test('a'.repeat(5000) + '!');
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe('safeNext (open-redirect guard)', () => {
  it.each([
    ['/account', '/account'],
    ['/recipes?tab=2', '/recipes?tab=2'],
    ['//evil.com', '/'],
    ['/\\evil.com', '/'],
    ['https://evil.com', '/'],
    ['javascript:alert(1)', '/'],
    ['', '/'],
    [null, '/'],
    [undefined, '/'],
    ['/ok\nSet-Cookie: x=1', '/'],
    ['/path\\..\\x', '/'],
  ])('safeNext(%j) -> %j', (input, expected) => {
    expect(safeNext(input as string | null | undefined)).toBe(expected);
  });
});

describe('text helpers', () => {
  it('escapeHtml escapes the five dangerous characters', () => {
    expect(escapeHtml(`<img src="x" onerror='a&b'>`)).toBe('&lt;img src=&quot;x&quot; onerror=&#39;a&amp;b&#39;&gt;');
  });

  it('stripControl removes control characters but keeps normal text', () => {
    expect(stripControl('a\u0000b\u0007c\u001bd\u2028e')).toBe('abcde');
    expect(stripControl('line one\nline two\ttabbed')).toBe('line one\nline two\ttabbed');
  });

  it('maskEmail keeps the domain and two characters of the name', () => {
    expect(maskEmail('devesh@savora.test')).toBe('de***@savora.test');
    expect(maskEmail('a@x.io')).toBe('a***@x.io');
    expect(maskEmail('not-an-email')).toContain('***');
  });

  it('truncate adds an ellipsis only when needed', () => {
    expect(truncate('abcdef', 3)).toBe('abc...');
    expect(truncate('abc', 3)).toBe('abc');
  });
});

describe('prototype pollution + nesting guards', () => {
  it('hasPollutionKeys finds __proto__ / constructor / prototype at any depth', () => {
    expect(hasPollutionKeys(JSON.parse('{"a":{"b":[{"__proto__":{"x":1}}]}}'))).toBe(true);
    expect(hasPollutionKeys({ constructor: { prototype: {} } })).toBe(true);
    expect(hasPollutionKeys({ a: { prototype: 1 } })).toBe(true);
    expect(hasPollutionKeys({ a: { b: 'constructor' } })).toBe(false);
    expect(hasPollutionKeys({ name: 'Asha', tags: ['x'] })).toBe(false);
    expect(hasPollutionKeys('string')).toBe(false);
  });

  it('jsonDepth measures nesting without parsing and ignores brackets inside strings', () => {
    expect(jsonDepth('{"a":[1,{"b":2}]}')).toBe(3);
    expect(jsonDepth('{"a":"[[[[[[[["}')).toBe(1);
    expect(jsonDepth('{"a":"\\"[["}')).toBe(1);
    expect(jsonDepth('['.repeat(3000))).toBeGreaterThan(64);
  });
});

describe('readBodyLimited', () => {
  const post = (body: BodyInit | null, headers?: Record<string, string>) => new Request('http://localhost/x', { method: 'POST', body, headers });

  it('returns the text for small bodies and empty string without a body', async () => {
    expect(await readBodyLimited(post('{"a":1}'), 100)).toBe('{"a":1}');
    expect(await readBodyLimited(new Request('http://localhost/x'), 100)).toBe('');
  });

  it('rejects an over-limit body with 413, before buffering it all', async () => {
    await expect(readBodyLimited(post('x'.repeat(2000)), 100)).rejects.toMatchObject({ status: 413 });
    await expect(readBodyLimited(post('x'.repeat(2000)), 100)).rejects.toBeInstanceOf(ApiError);
  });

  it('aborts a chunked stream that has no Content-Length once it passes the limit', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new TextEncoder().encode('y'.repeat(64)));
        if (pulled > 1000) controller.close();
      },
    });
    const req = new Request('http://localhost/x', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
    await expect(readBodyLimited(req, 200)).rejects.toMatchObject({ status: 413 });
    expect(pulled).toBeLessThan(20); // gave up early instead of draining the whole stream
  });

  it('honours a lying Content-Length header', async () => {
    await expect(readBodyLimited(post('ok', { 'content-length': '999999' }), 100)).rejects.toMatchObject({ status: 413 });
  });
});
