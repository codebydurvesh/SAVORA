import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecurityEvent } from '@/models/SecurityEvent';
import { logSecurityEvent, recordSecurityEvent } from '@/lib/security/audit';
import { EVENT_ID_RE, newEventId } from '@/lib/security/ids';
import { consume } from '@/lib/security/rate-limit';
import { setupTestDB } from '../../helpers';

setupTestDB();

afterEach(() => vi.restoreAllMocks());

const base = { type: 'sqli', severity: 'high' as const, ip: '203.0.113.7', path: '/api/auth/login', blocked: true };

describe('event ids', () => {
  it('look like EVT-XXXXXXXX (Crockford base32) and do not repeat', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newEventId()));
    expect(ids.size).toBe(2000);
    for (const id of ids) expect(id).toMatch(EVENT_ID_RE);
    expect('EVT-ILOU0000').not.toMatch(EVENT_ID_RE); // I, L, O, U are not in the alphabet
  });
});

describe('logSecurityEvent', () => {
  it('stores the event and returns its public reference', async () => {
    const id = await logSecurityEvent({ ...base, method: 'post', payload: "' OR 1=1--", ruleIds: ['SQLI-02'], score: 11, userAgent: 'sqlmap/1.8' });
    expect(id).toMatch(EVENT_ID_RE);
    const doc = await SecurityEvent.findOne({ eventId: id }).lean();
    expect(doc).toMatchObject({ type: 'sqli', severity: 'high', owasp: 'A03', blocked: true, ip: '203.0.113.7', method: 'POST', ruleIds: ['SQLI-02'], score: 11 });
    expect(doc?.createdAt).toBeInstanceOf(Date);
  });

  it('masks and hashes e-mail addresses, never storing them', async () => {
    const id = await logSecurityEvent({ ...base, type: 'login_failed', severity: 'low', blocked: false, email: 'Devesh@Savora.test' });
    const doc = await SecurityEvent.findOne({ eventId: id }).lean();
    expect(doc?.emailMasked).toBe('de***@savora.test');
    expect(doc?.emailHash).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(doc)).not.toMatch(/devesh@savora\.test/i);
  });

  it('truncates payloads, strips control characters and caps details', async () => {
    const id = await logSecurityEvent({
      ...base,
      payload: `<script>${'A'.repeat(1000)}\u0000\u0007</script>`,
      userAgent: 'U'.repeat(500),
      details: { blob: 'x'.repeat(5000) },
    });
    const doc = await SecurityEvent.findOne({ eventId: id }).lean();
    expect(doc?.payload?.length).toBeLessThanOrEqual(303);
    expect(doc?.payload).not.toMatch(/[\u0000\u0007]/);
    expect(doc?.userAgent?.length).toBeLessThanOrEqual(203);
    expect(JSON.stringify(doc?.details).length).toBeLessThan(700);
    expect(doc?.details).toMatchObject({ truncated: true });
  });

  it('accepts event types it does not know (F1-F8 log their own) and files them under OTHER', async () => {
    const known = await logSecurityEvent({ ...base, type: 'prompt_injection', severity: 'medium' });
    const leak = await logSecurityEvent({ ...base, type: 'prompt_leak_attempt', severity: 'medium' });
    const odd = await logSecurityEvent({ ...base, type: 'something_new' });
    expect((await SecurityEvent.findOne({ eventId: known }).lean())?.owasp).toBe('LLM01');
    expect((await SecurityEvent.findOne({ eventId: leak }).lean())?.owasp).toBe('LLM01');
    expect((await SecurityEvent.findOne({ eventId: odd }).lean())?.owasp).toBe('OTHER');
  });

  it('honours a pre-generated reference (the edge middleware shows it to the client before the event is stored)', async () => {
    const eventId = newEventId();
    const res = await recordSecurityEvent({ ...base, eventId });
    expect(res).toEqual({ id: eventId, stored: true });
    expect(await SecurityEvent.countDocuments({ eventId })).toBe(1);
  });

  it('never throws and returns null when the database fails; recordSecurityEvent still hands back a reference', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(SecurityEvent, 'create').mockRejectedValue(new Error('db down') as never);
    expect(await logSecurityEvent(base)).toBeNull();
    const r = await recordSecurityEvent(base);
    expect(r.stored).toBe(false);
    expect(r.id).toMatch(EVENT_ID_RE);
  });

  it('retries once with a fresh id on a (40-bit) reference collision', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const first = await logSecurityEvent(base);
    const spy = vi.spyOn(SecurityEvent, 'create');
    spy.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }) as never);
    const second = await logSecurityEvent(base);
    expect(second).toMatch(EVENT_ID_RE);
    expect(second).not.toBe(first);
  });

  it('rejects an invalid severity by falling back to low', async () => {
    const id = await logSecurityEvent({ ...base, severity: 'catastrophic' as never });
    expect((await SecurityEvent.findOne({ eventId: id }).lean())?.severity).toBe('low');
  });

  it('floods are sampled: after 200 full events per IP per minute only about 1 in 10 is stored', async () => {
    for (let i = 0; i < 201; i++) await consume({ rule: 'evtlog', subject: '198.51.100.50', limit: 200, windowSec: 60 });
    let returned = 0;
    for (let i = 0; i < 20; i++) {
      const res = await recordSecurityEvent({ ...base, ip: '198.51.100.50' });
      expect(res.id).toMatch(EVENT_ID_RE); // the caller always gets a reference
      returned++;
    }
    const stored = await SecurityEvent.find({ ip: '198.51.100.50' }).lean();
    expect(returned).toBe(20);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.length).toBeLessThanOrEqual(3);
    expect(stored.every((s) => (s.details as { sampled?: boolean } | undefined)?.sampled === true)).toBe(true);
    // a different IP is not affected
    const other = await recordSecurityEvent({ ...base, ip: '198.51.100.51' });
    expect(other.stored).toBe(true);
  });

  it('TTL index keeps events for SECURITY_EVENT_TTL_DAYS (default 30) and the eventId is unique', async () => {
    const indexes = await SecurityEvent.collection.indexes();
    const ttl = indexes.find((i) => i.key.createdAt === 1);
    expect(ttl?.expireAfterSeconds).toBe(30 * 86_400);
    expect(indexes.some((i) => i.key.eventId === 1 && i.unique)).toBe(true);
  });
});
