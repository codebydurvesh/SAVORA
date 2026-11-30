import { describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/security/blocked/route';
import { SHIELD_DATA_HEADER, SHIELD_SIG_HEADER, signBlock, type ShieldBlockData } from '@/lib/security/edge-sign';
import { newEventId } from '@/lib/security/ids';
import { SecurityEvent } from '@/models/SecurityEvent';
import { callRoute, setupTestDB } from '../../helpers';

setupTestDB();

const data = (over: Partial<ShieldBlockData> = {}): ShieldBlockData => ({
  ref: newEventId(),
  type: 'sqli',
  severity: 'high',
  status: 403,
  ip: '203.0.113.9',
  method: 'POST',
  path: '/api/auth/login',
  ua: 'sqlmap/1.8',
  payload: "' OR '1'='1' --",
  ruleIds: ['SQLI-01', 'SQLI-02'],
  score: 11,
  ts: Date.now(),
  ...over,
});

async function hit(d: ShieldBlockData, headers: Record<string, string> = {}, method: 'GET' | 'POST' = 'POST') {
  const signed = await signBlock(d);
  return callRoute(method === 'GET' ? GET : POST, {
    method,
    url: '/api/security/blocked',
    headers: { [SHIELD_DATA_HEADER]: signed.data, [SHIELD_SIG_HEADER]: signed.sig, ...headers },
    ...(method === 'POST' ? { body: { whatever: 'the original body is never read' } } : {}),
  });
}

describe('/api/security/blocked (sink for edge-blocked requests)', () => {
  it('a valid signature stores the event under the SAME reference the middleware showed, then answers 403 as JSON', async () => {
    const d = data();
    const res = await hit(d);
    expect(res.status).toBe(403);
    expect(res.json).toEqual({ success: false, message: `Request blocked by SAVORA Shield (ref ${d.ref})`, errors: { _ref: [d.ref] } });
    expect(res.headers.get('x-shield-ref')).toBe(d.ref);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const event = await SecurityEvent.findOne({ eventId: d.ref }).lean();
    expect(event).toMatchObject({
      type: 'sqli',
      severity: 'high',
      blocked: true,
      ip: '203.0.113.9',
      method: 'POST',
      path: '/api/auth/login',
      userAgent: 'sqlmap/1.8',
      payload: "' OR '1'='1' --",
      owasp: 'A03',
      ruleIds: ['SQLI-01', 'SQLI-02'],
      score: 11,
    });
    expect(event?.details).toMatchObject({ layer: 'middleware' });
  });

  it('browser navigations get a branded HTML page (the reference is escaped)', async () => {
    const d = data({ type: 'xss', path: '/recipes?search=<script>alert(1)</script>', payload: '<script>alert(1)</script>' });
    const res = await hit(d, { accept: 'text/html,application/xhtml+xml', 'sec-fetch-dest': 'document' }, 'GET');
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.text).toContain('Request blocked by SAVORA Shield');
    expect(res.text).toContain(d.ref);
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toMatch(/role="alert"/);
    expect(await SecurityEvent.countDocuments({ eventId: d.ref })).toBe(1);
  });

  it('413 for oversized payloads', async () => {
    const d = data({ type: 'oversized_payload', severity: 'medium', status: 413, payload: 'content-length 2097152 > 4096' });
    const res = await hit(d);
    expect(res.status).toBe(413);
    expect(res.json.message).toContain(d.ref);
    expect((await SecurityEvent.findOne({ eventId: d.ref }).lean())?.type).toBe('oversized_payload');
  });

  it('works for every method the original request may have used', async () => {
    const d = data();
    const res = await hit(d, {}, 'GET');
    expect(res.status).toBe(403);
  });

  it('a request without a signature (a direct hit) gets a plain 404 and logs nothing', async () => {
    const res = await callRoute(GET, { url: '/api/security/blocked' });
    expect(res.status).toBe(404);
    expect(await SecurityEvent.countDocuments()).toBe(0);
  });

  it('a tampered signature, tampered data or a replayed (expired) description is refused and logs nothing', async () => {
    const d = data();
    const signed = await signBlock(d);
    const flip = (s: string) => s.slice(0, -1) + (s.endsWith('a') ? 'b' : 'a');

    const badSig = await callRoute(GET, { url: '/api/security/blocked', headers: { [SHIELD_DATA_HEADER]: signed.data, [SHIELD_SIG_HEADER]: flip(signed.sig) } });
    const badData = await callRoute(GET, { url: '/api/security/blocked', headers: { [SHIELD_DATA_HEADER]: flip(signed.data), [SHIELD_SIG_HEADER]: signed.sig } });
    const stale = await signBlock(data({ ts: Date.now() - 120_000 }));
    const replay = await callRoute(GET, { url: '/api/security/blocked', headers: { [SHIELD_DATA_HEADER]: stale.data, [SHIELD_SIG_HEADER]: stale.sig } });
    const garbage = await callRoute(GET, { url: '/api/security/blocked', headers: { [SHIELD_DATA_HEADER]: 'x'.repeat(9000), [SHIELD_SIG_HEADER]: 'a'.repeat(64) } });

    for (const res of [badSig, badData, replay, garbage]) expect(res.status).toBe(404);
    expect(await SecurityEvent.countDocuments()).toBe(0);
  });

  it('a signature made with a different secret is worthless (clients cannot forge security events)', async () => {
    const original = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = 'attacker-guess-0123456789abcdef0123456789abcdef';
    const forged = await signBlock(data({ type: 'admin_action' }));
    process.env.JWT_ACCESS_SECRET = original;
    const res = await callRoute(GET, { url: '/api/security/blocked', headers: { [SHIELD_DATA_HEADER]: forged.data, [SHIELD_SIG_HEADER]: forged.sig } });
    expect(res.status).toBe(404);
    expect(await SecurityEvent.countDocuments()).toBe(0);
  });

  it('still answers 403 with the reference when the event cannot be stored (never a 500 for a blocked attack)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(SecurityEvent, 'create').mockRejectedValue(new Error('db down') as never);
    const d = data({ ref: 'EVT-ZZZZZZZZ' });
    const res = await hit(d);
    expect(res.status).toBe(403);
    expect(res.json.errors._ref).toEqual(['EVT-ZZZZZZZZ']);
    vi.restoreAllMocks();
  });
});
