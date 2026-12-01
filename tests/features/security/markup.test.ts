import { describe, expect, it } from 'vitest';
import { hasHtmlMarkup, isPlainText, NO_MARKUP_MESSAGE, plainText } from '@/lib/security/markup';

/**
 * `markup.ts` is the stored-XSS guard for fields the body WAF never sees (multipart recipe / ingredient forms).
 * It must accept everything a cook really types and reject anything a browser could parse as markup or a script URL.
 */

const BENIGN = [
  'Bake at < 180C & serve > hot',
  `Tom & Jerry's "best" dal`,
  'Mac & Cheese 5% off',
  'Cook for < half an hour, then rest',
  'Roast until the temperature is > 80 and < 100 degrees',
  'a bold expression (of spice)',
  'I <3 this dal',
  'x<=5 and y>=3',
  'Dal Makhani 100% pure, 2-3 servings',
  '1/2 cup (about 5% less) + 1 tbsp',
  "Salt & pepper, to taste; don't over-cook",
  'Roast at 200°C -> 25 min',
  'Crème brûlée',
  'दाल तड़का',
  'Order on Monday = fresh by Friday', // "on" + "=" must not read as an event handler
  'Keep document.cookie jar closed', // weight-4 WAF signature alone is prose, not an attack
  '',
];

const MALICIOUS = [
  '<b>x</b>',
  '</div>',
  '<!-- comment -->',
  '<?xml version="1.0"?>',
  '<script>alert(1)</script>',
  `<script>alert('XSS')</script>`,
  '<img src=x onerror=alert(1)>',
  `<img src=x onerror=alert('XSS')>`,
  '<svg onload=alert(1)>',
  '<svg/onload=alert(1)>',
  '"><svg onload=alert(1)>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<a href="javascript:alert(1)">click</a>',
  'javascript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'x" onmouseover="alert(1)',
  "' onfocus=alert(1) autofocus x='",
  // case, spacing and line-break obfuscation
  '<ScRiPt>alert(1)</sCrIpT>',
  '<SCRIPT SRC=//evil.example/x.js></SCRIPT>',
  '<script >alert(1)</script >',
  '<IMG SRC=x ONERROR=alert(1)>',
  '<img   src=x   onerror = alert(1) >',
  '<img\nsrc=x\nonerror=alert(1)>',
  '<scr<script>ipt>alert(1)</scr</script>ipt>',
  'JaVaScRiPt:alert(1)',
  'java​script:alert(1)',
  // entity, percent and full-width encodings
  '&lt;script&gt;alert(1)&lt;/script&gt;',
  '&lt;b&gt;bold&lt;/b&gt;',
  '&#60;img src=x onerror=alert(1)&#62;',
  '&#x3c;svg onload=alert(1)&#x3e;',
  '&LT;script&GT;alert(1)',
  'javascript&colon;alert(1)',
  '%3Cscript%3Ealert(1)%3C%2Fscript%3E',
  '%253Cb%253Ex%253C%252Fb%253E',
  '＜script＞alert(1)＜/script＞',
  '＜b＞x＜/b＞',
];

describe('hasHtmlMarkup: ordinary text is accepted', () => {
  it.each(BENIGN)('accepts %j', (text) => {
    expect(hasHtmlMarkup(text)).toBe(false);
    expect(isPlainText(text)).toBe(true);
  });
});

describe('hasHtmlMarkup: markup and script content is rejected', () => {
  it.each(MALICIOUS)('rejects %j', (text) => {
    expect(hasHtmlMarkup(text)).toBe(true);
    expect(isPlainText(text)).toBe(false);
  });

  it('rejects a payload hidden at the end of an otherwise normal sentence', () => {
    expect(hasHtmlMarkup(`${'Simmer gently and stir. '.repeat(20)}<img src=x onerror=alert(1)>`)).toBe(true);
  });

  it('rejects a tag even when the text is far longer than the WAF inspection window', () => {
    // inspectText only looks at the head and tail of very long input; the tag check scans everything
    expect(hasHtmlMarkup(`${'a'.repeat(40_000)}<b>${'a'.repeat(40_000)}`)).toBe(true);
  });
});

describe('hasHtmlMarkup: linear time on pathological input (no ReDoS)', () => {
  const started = (): number => Date.now();
  it.each([
    ['one "<" followed by 200k spaces', `<${' '.repeat(200_000)}1`],
    ['200k "<" characters', '<'.repeat(200_000)],
    ['"a<" repeated', 'a< '.repeat(60_000)],
    ['unterminated tag with 200k attribute chars', `<img ${'x=y '.repeat(50_000)}`],
  ])('%s', (_label, text) => {
    const t0 = started();
    hasHtmlMarkup(text);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe('plainText(): zod schema', () => {
  it('trims and accepts ordinary text', () => {
    const r = plainText(100).safeParse(`  Tom & Jerry's "best" dal  `);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toBe(`Tom & Jerry's "best" dal`);
  });

  it('fails with the shared message for markup', () => {
    const r = plainText(100).safeParse('<img src=x onerror=alert(1)>');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message)).toEqual([NO_MARKUP_MESSAGE]);
  });

  it('enforces min and max like a normal string, with a custom required message', () => {
    expect(plainText(5).safeParse('abcdef').success).toBe(false);
    const empty = plainText(5, { message: 'Title is required' }).safeParse('   ');
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0].message).toBe('Title is required');
    expect(plainText(5, { min: 0 }).safeParse('').success).toBe(true);
  });

  it('chains with optional() and default()', () => {
    expect(plainText(20).optional().safeParse(undefined).success).toBe(true);
    expect(plainText(20).optional().safeParse('<b>').success).toBe(false);
    const d = plainText(20).default('none').parse(undefined);
    expect(d).toBe('none');
  });
});
