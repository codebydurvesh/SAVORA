import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiHandler, ok } from '@/lib/api';
import { shieldGuard, shieldMessage } from '@/lib/security/shield';
import { SecurityEvent } from '@/models/SecurityEvent';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const SHIELD_REF = /^Request blocked by SAVORA Shield \(ref EVT-[0-9A-HJKMNP-TV-Z]{8}\)$/;
const echo = apiHandler(async (req) => ({ got: await req.json().catch(() => null) }));
const saved = process.env.SHIELD_MODE;
afterEach(() => {
  if (saved === undefined) delete process.env.SHIELD_MODE;
  else process.env.SHIELD_MODE = saved;
  vi.restoreAllMocks();
});

describe('apiHandler runs the shield on every route (standard profile)', () => {
  it('blocks injection in a JSON body with 403 + public reference + stored event, before the handler runs', async () => {
    const handler = vi.fn(async () => 'ran');
    const route = apiHandler(handler);
    const res = await callRoute(route, { method: 'POST', body: { comment: "' UNION SELECT username,password FROM users--" } });
    expect(res.status).toBe(403);
    expect(res.json.message).toMatch(SHIELD_REF);
    expect(handler).not.toHaveBeenCalled();
    const ref = res.json.errors._ref[0];
    expect(res.headers.get('x-shield-ref')).toBe(ref);
    expect(await SecurityEvent.findOne({ eventId: ref }).lean()).toMatchObject({ type: 'sqli', blocked: true, method: 'POST' });
  });

  it.each([
    ['nosqli', { filter: { $where: 'sleep(5000)' } }],
    ['xss', { text: '<img src=x onerror=alert(1)>' }],
    ['path_traversal', { file: '../../../etc/passwd' }],
    ['command_injection', { q: '${jndi:ldap://127.0.0.1/a}' }],
    ['prototype_pollution', JSON.parse('{"profile":{"__proto__":{"admin":true}}}')],
  ])('classifies %s', async (type, body) => {
    const res = await callRoute(echo, { method: 'POST', body });
    expect(res.status).toBe(403);
    expect((await SecurityEvent.findOne({ eventId: res.json.errors._ref[0] }).lean())?.type).toBe(type);
  });

  it('inspects the query string of GET requests too (defence in depth when the middleware is skipped)', async () => {
    const res = await callRoute(echo, { url: '/api/x?category[$ne]=zzz' });
    expect(res.status).toBe(403);
    expect((await SecurityEvent.findOne({}).lean())?.type).toBe('nosqli');
    const fine = await callRoute(echo, { url: '/api/x?search=dal%20tadka&limit=20' });
    expect(fine.status).toBe(200);
  });

  it('lets realistic feature traffic through untouched (ingredients, chat, profile, lists, labels)', async () => {
    const bodies = [
      { message: 'how do I know when the saute is done; is 1 tbsp ok?' },
      { name: 'Ingredients: Wheat flour (gluten), sugar; may contain traces of nuts. E322 (soy lecithin)' },
      { text: 'Dal tadka\n1 cup toor dal\n2 tbsp ghee; salt to taste' },
      { items: ['2 kg onions', 'a bunch of spinach', '500ml milk'] },
      { title: 'South-Indian comfort week', note: "Chef's special: 50% off" },
      { dislikedIngredients: ['c++', '(x', '$', 'mushroom'] },
      { ingredients: [{ name: 'Toor dal', quantity: '1 cup' }, { name: 'Salt & pepper', quantity: 'to taste' }], steps: [{ instruction: 'Boil; simmer; serve. Drop the heat to low.' }] },
      { comment: 'Tom & "J" <b>bold</b> \'x\'' },
    ];
    for (const body of bodies) {
      const res = await callRoute(echo, { method: 'POST', body });
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(res.json.data.got).toEqual(body);
    }
    expect(await SecurityEvent.countDocuments()).toBe(0);
  });

  it('the request body stays readable for the handler (the shield only inspects a clone)', async () => {
    const res = await callRoute(echo, { method: 'POST', body: { a: 1, b: ['x'] } });
    expect(res.json.data.got).toEqual({ a: 1, b: ['x'] });
  });

  it('x-www-form-urlencoded bodies are inspected as well', async () => {
    const route = apiHandler(async () => 'ran');
    const { NextRequest } = await import('next/server');
    const req = new NextRequest('http://localhost:3000/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=Asha&bio=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
    });
    const blocked = await route(req, { params: Promise.resolve({}) });
    expect(blocked.status).toBe(403);
  });

  it('multipart and binary bodies are NOT inspected (size cap only): a recipe photo is never misread as an attack', async () => {
    const route = apiHandler(async (req) => ({ size: (await req.formData().then((f) => (f.get('image') as File).size)) }));
    const form = new FormData();
    form.append('image', new File([Buffer.from('<script>alert(1)</script> and other bytes that look scary in an image')], 'x.png', { type: 'image/png' }));
    form.append('title', 'Test Dal');
    const res = await callRoute(route, { method: 'POST', formData: form });
    expect(res.status).toBe(200);
    expect(res.json.data.size).toBeGreaterThan(10);
  });

  it('deeply nested JSON is refused with 400 (no stack overflow) and logged', async () => {
    const route = apiHandler(async () => 'ran');
    const body = '['.repeat(3000) + ']'.repeat(3000);
    const { NextRequest } = await import('next/server');
    const res = await route(new NextRequest('http://localhost:3000/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body }), { params: Promise.resolve({}) });
    expect(res.status).toBe(400);
    expect(await SecurityEvent.countDocuments({ type: 'oversized_payload' })).toBe(1);
  });

  it('bodies over the default 100 KB cap are refused with 413 and a reference', async () => {
    const res = await callRoute(echo, { method: 'POST', body: { blob: 'a'.repeat(120_000) } });
    expect(res.status).toBe(413);
    expect(res.headers.get('x-shield-ref')).toMatch(/^EVT-/);
  });

  it('malformed JSON still gets the route’s own 400, but an attack string inside it is caught first', async () => {
    const { NextRequest } = await import('next/server');
    const mk = (body: string) => new NextRequest('http://localhost:3000/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect((await echo(mk('{not json'), { params: Promise.resolve({}) })).status).toBe(200); // echo swallows the parse error
    const attack = await echo(mk(`{'q': "' OR 1=1 UNION SELECT 1,2 --"`), { params: Promise.resolve({}) });
    expect(attack.status).toBe(403);
  });

  it('SHIELD_MODE=monitor logs the attempt but does not block (development only)', async () => {
    process.env.SHIELD_MODE = 'monitor';
    const res = await callRoute(echo, { method: 'POST', body: { text: '<script>alert(1)</script>' } });
    expect(res.status).toBe(200);
    const e = await SecurityEvent.findOne({ type: 'xss' }).lean();
    expect(e).toMatchObject({ blocked: false });
  });

  it('shield:"off" skips inspection (admin playground / CSP reports)', async () => {
    const route = apiHandler(async (req) => ({ got: await req.json() }), { shield: 'off' });
    const res = await callRoute(route, { method: 'POST', body: { text: '<script>alert(1)</script>' } });
    expect(res.status).toBe(200);
  });

  it('the strict profile blocks what the standard profile tolerates in free text', async () => {
    const strict = apiHandler(async () => 'ran', { shield: 'strict' });
    const standard = apiHandler(async () => 'ran');
    const body = { name: "admin'--" };
    expect((await callRoute(strict, { method: 'POST', body })).status).toBe(403);
    expect((await callRoute(standard, { method: 'POST', body })).status).toBe(200);
  });

  it('shieldGuard can be called directly and throws an ApiError with the reference in three places', async () => {
    const req = new Request('http://localhost:3000/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: '<script>x</script>' }) });
    await expect(shieldGuard(req, { ip: '203.0.113.1' })).rejects.toMatchObject({
      status: 403,
      headers: { 'X-Shield-Ref': expect.stringMatching(/^EVT-/) },
      errors: { _ref: [expect.stringMatching(/^EVT-/)] },
    });
    expect(shieldMessage('EVT-AAAAAAAA')).toBe('Request blocked by SAVORA Shield (ref EVT-AAAAAAAA)');
  });
});

describe('apiHandler rate limiting', () => {
  it('answers 429 with Retry-After and errors._retryAfterSec, and logs a low-severity rate_limited event', async () => {
    const route = apiHandler(async () => 'ran', { rateLimit: { key: 'test:limited', limit: 2, windowSec: 60 } });
    expect((await callRoute(route)).status).toBe(200);
    expect((await callRoute(route)).status).toBe(200);
    const res = await callRoute(route);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(res.json.errors._retryAfterSec[0]).toBe(res.headers.get('retry-after'));
    await vi.waitFor(async () => expect(await SecurityEvent.countDocuments({ type: 'rate_limited' })).toBe(1));
  });

  it('limits per user for signed-in callers and per IP for anonymous ones', async () => {
    const route = apiHandler(async () => 'ran', { auth: 'optional', rateLimit: { key: 'test:peruser', limit: 1, windowSec: 60 } });
    const a = await createTestUser();
    const b = await createTestUser();
    expect((await callRoute(route, { cookie: a.cookie })).status).toBe(200);
    expect((await callRoute(route, { cookie: a.cookie })).status).toBe(429);
    expect((await callRoute(route, { cookie: b.cookie })).status).toBe(200);
    expect((await callRoute(route)).status).toBe(200);
    expect((await callRoute(route)).status).toBe(429);
  });

  it('still passes a streaming Response through untouched', async () => {
    const original = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('x')); c.close(); } }), { headers: { 'content-type': 'text/plain' } });
    const route = apiHandler(async () => original, { rateLimit: { key: 'test:stream', limit: 5, windowSec: 60 } });
    const res = await callRoute(route, { method: 'POST', body: { message: 'hello' }, readBody: false });
    expect(res.response).toBe(original);
    expect(original.bodyUsed).toBe(false);
  });

  it('keeps the unknown-error response generic (no internals) and ok() unchanged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = await callRoute(apiHandler(async () => { throw new Error('mongo://user:pass@host exploded'); }));
    expect(boom.status).toBe(500);
    expect(boom.text).not.toMatch(/mongo|pass|exploded/);
    expect((await callRoute(apiHandler(async () => ok({ a: 1 })))).json).toEqual({ success: true, data: { a: 1 } });
  });
});
