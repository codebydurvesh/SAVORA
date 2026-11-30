import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimit } from '@/models/RateLimit';
import { checkRateLimit, consume, retryAfterFor, setClock } from '@/lib/security/rate-limit';
import { setupTestDB } from '../../helpers';

setupTestDB();

/** An instant exactly at the start of a 60 s window, so bucket maths in the tests is exact. */
const T0 = Math.floor(Date.now() / 60_000) * 60_000 + 60_000;
const spec = (over: Partial<Parameters<typeof consume>[0]> = {}) => ({ rule: 'test:rule', subject: 'ip:1.1.1.1', limit: 10, windowSec: 60, ...over });

beforeEach(() => setClock(() => T0));
afterEach(() => {
  setClock(null);
  vi.restoreAllMocks();
});

describe('sliding window counter', () => {
  it('allows up to the limit, then denies with a retry hint', async () => {
    for (let i = 1; i <= 10; i++) {
      const r = await consume(spec());
      expect(r.allowed, `request ${i}`).toBe(true);
      expect(r.remaining).toBe(10 - i);
    }
    const denied = await consume(spec());
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(denied.retryAfterSec).toBeLessThanOrEqual(60);
    expect(denied.limit).toBe(10);
  });

  it('slides: half way into the next window only half of the previous window still counts', async () => {
    for (let i = 0; i < 10; i++) await consume(spec());
    setClock(() => T0 + 60_000 + 30_000); // 50% into the next window
    const r = await consume(spec()); // cur = 1, prev = 10 -> estimate 1 + 10 * 0.5 = 6
    expect(r.allowed).toBe(true);
    expect(r.remaining).toBe(4);
  });

  it('a full idle window forgives everything', async () => {
    for (let i = 0; i < 15; i++) await consume(spec());
    setClock(() => T0 + 3 * 60_000);
    const r = await consume(spec());
    expect(r.allowed).toBe(true);
    expect(r.remaining).toBe(9);
  });

  it('is atomic: 50 concurrent calls with limit 10 allow exactly 10', async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => consume(spec({ subject: 'ip:burst' }))));
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
  });

  it('isolates subjects and rules from each other', async () => {
    for (let i = 0; i < 11; i++) await consume(spec());
    expect((await consume(spec())).allowed).toBe(false);
    expect((await consume(spec({ subject: 'ip:2.2.2.2' }))).allowed).toBe(true);
    expect((await consume(spec({ rule: 'other:rule' }))).allowed).toBe(true);
  });

  it('creates TTL-indexed buckets (expireAfterSeconds 0) that expire after two windows', async () => {
    await consume(spec());
    const doc = await RateLimit.findOne({}).lean();
    expect(doc?.expireAt.getTime()).toBe(T0 + 2 * 60_000);
    const indexes = await RateLimit.collection.indexes();
    expect(indexes.some((i) => i.key.expireAt === 1 && i.expireAfterSeconds === 0)).toBe(true);
    expect(indexes.some((i) => i.key.key === 1 && i.unique)).toBe(true);
  });
});

describe('checkRateLimit (fixed signature used by apiHandler)', () => {
  it('limits anonymous callers per IP and signed-in callers per user', async () => {
    const rule = { key: 'feature:thing', limit: 2, windowSec: 60 };
    expect((await checkRateLimit(rule, { ip: '9.9.9.9' })).allowed).toBe(true);
    expect((await checkRateLimit(rule, { ip: '9.9.9.9' })).allowed).toBe(true);
    const third = await checkRateLimit(rule, { ip: '9.9.9.9' });
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThan(0);

    // same IP, but a signed-in user has their own bucket
    expect((await checkRateLimit(rule, { ip: '9.9.9.9', userId: 'u1' })).allowed).toBe(true);
    // two users behind the same IP do not share a bucket
    for (let i = 0; i < 2; i++) await checkRateLimit(rule, { ip: '9.9.9.9', userId: 'u2' });
    expect((await checkRateLimit(rule, { ip: '9.9.9.9', userId: 'u2' })).allowed).toBe(false);
    expect((await checkRateLimit(rule, { ip: '9.9.9.9', userId: 'u3' })).allowed).toBe(true);
  });

  it('fails OPEN for ordinary rules and CLOSED for auth:* rules when the database errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(RateLimit, 'findOneAndUpdate').mockImplementation((() => {
      throw new Error('db down');
    }) as never);
    const open = await checkRateLimit({ key: 'recipes:comment', limit: 5, windowSec: 60 }, { ip: '1.1.1.1' });
    expect(open.allowed).toBe(true);
    const closed = await checkRateLimit({ key: 'auth:login', limit: 5, windowSec: 60 }, { ip: '1.1.1.1' });
    expect(closed).toMatchObject({ allowed: false, remaining: 0 });
    expect(closed.retryAfterSec).toBeGreaterThan(0);
  });
});

describe('retryAfterFor', () => {
  it('waits for the next window when the current bucket alone exceeds the limit', () => {
    // 12 requests in the window, limit 10, at the very start: next window's estimate = 12 * (1 - f) <= 10 -> f >= 1/6
    expect(retryAfterFor(12, 0, 10, 60_000, 0)).toBe(Math.ceil((60_000 + (1 - 10 / 12) * 60_000) / 1000) > 60 ? 60 : Math.ceil((60_000 + (1 - 10 / 12) * 60_000) / 1000));
  });

  it('is capped at the window length and is at least one second', () => {
    expect(retryAfterFor(1000, 0, 10, 60_000, 0)).toBe(60);
    expect(retryAfterFor(10, 10, 10, 60_000, 59_999)).toBeGreaterThanOrEqual(1);
  });

  it('inside a window the previous bucket decays linearly', () => {
    // cur 5, prev 20, limit 10: need prev * (1 - f) <= 5 -> f >= 0.75; now f = 0.25 -> wait half a window = 30 s
    expect(retryAfterFor(5, 20, 10, 60_000, 15_000)).toBe(30);
  });
});
