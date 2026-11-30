/**
 * The AI persistence layer against a real (in-memory) MongoDB: cache, usage log, TTL indexes, stats aggregation,
 * plus an end-to-end aiJSON run through the real store (fetch is still mocked).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { aiJSON, getAiUsageStats } from '@/lib/ai';
import { cacheGet, cacheKey, cacheSet, logUsage } from '@/lib/ai/store';
import { AiCache } from '@/models/AiCache';
import { AI_USAGE_TTL_SECONDS, AiUsageLog } from '@/models/AiUsageLog';
import { setupTestDB } from '../../helpers';
import { blockFetch, chat, fastTuning, installFetch } from './helpers';

setupTestDB();

let restoreTuning: () => void;
const savedEnv = { ...process.env };
beforeEach(() => {
  process.env.GROQ_API_KEY = 'test-key';
  blockFetch();
  restoreTuning = fastTuning();
});
afterEach(() => {
  restoreTuning();
  vi.unstubAllGlobals();
  process.env = { ...savedEnv };
});

describe('AiCache', () => {
  it('stores and returns validated JSON; upserts on the same key', async () => {
    const key = cacheKey({ feature: 'f', tier: 'smart', system: 's', prompt: 'p', schemaDesc: 'd' });
    expect(await cacheGet(key)).toBeNull();
    await cacheSet(key, 'f', 'm1', { a: 1, nested: { list: [1, 2, 3] } }, 60);
    expect(await cacheGet(key)).toEqual({ response: { a: 1, nested: { list: [1, 2, 3] } }, model: 'm1' });
    await cacheSet(key, 'f', 'm2', { a: 2 }, 60);
    expect(await cacheGet(key)).toEqual({ response: { a: 2 }, model: 'm2' });
    expect(await AiCache.countDocuments({ key })).toBe(1);
  });

  it('caches top-level arrays and empty objects (Mixed, minimize: false)', async () => {
    await cacheSet('k-arr', 'f', 'm', [1, 2], 60);
    await cacheSet('k-empty', 'f', 'm', { inner: {} }, 60);
    expect((await cacheGet('k-arr'))?.response).toEqual([1, 2]);
    expect((await cacheGet('k-empty'))?.response).toEqual({ inner: {} });
  });

  it('does not return expired entries even before the TTL monitor deletes them', async () => {
    await cacheSet('k-old', 'f', 'm', { a: 1 }, 60);
    await AiCache.updateOne({ key: 'k-old' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await cacheGet('k-old')).toBeNull();
  });

  it('clamps absurd TTLs and sets expiresAt in the future', async () => {
    await cacheSet('k-ttl', 'f', 'm', { a: 1 }, 10 ** 12);
    const doc = await AiCache.findOne({ key: 'k-ttl' }).lean();
    const days = (doc!.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThanOrEqual(30.01);
  });

  it('has a unique key index and a TTL index on expiresAt', async () => {
    await AiCache.init();
    const indexes = await AiCache.collection.indexes();
    const ttl = indexes.find((i) => i.key.expiresAt === 1);
    expect(ttl?.expireAfterSeconds).toBe(0);
    const unique = indexes.find((i) => i.key.key === 1);
    expect(unique?.unique).toBe(true);
  });
});

describe('AiUsageLog', () => {
  it('records metadata and a sanitised error, never a prompt', async () => {
    await logUsage({
      feature: 'recommendations',
      model: 'openai/gpt-oss-120b',
      promptTokens: 120,
      completionTokens: 45,
      latencyMs: 812.6,
      ok: false,
      error: new Error('Groq HTTP 500: Bearer abc.def-123 and gsk_SUPERSECRETKEY123 leaked ' + 'x'.repeat(500)),
      userId: 'u-1',
    });
    const row = await AiUsageLog.findOne().lean();
    expect(row).toMatchObject({ feature: 'recommendations', model: 'openai/gpt-oss-120b', promptTokens: 120, completionTokens: 45, latencyMs: 813, cached: false, ok: false, userId: 'u-1' });
    expect(row!.error!.length).toBeLessThanOrEqual(300);
    expect(row!.error).not.toContain('SUPERSECRET');
    expect(row!.error).not.toContain('abc.def');
    expect(row!.createdAt).toBeInstanceOf(Date);
    expect(Object.keys(row!)).not.toEqual(expect.arrayContaining(['prompt', 'response']));
  });

  it('has a 30-day TTL index on createdAt', async () => {
    await AiUsageLog.init();
    const indexes = await AiUsageLog.collection.indexes();
    expect(indexes.find((i) => i.key.createdAt === 1)?.expireAfterSeconds).toBe(AI_USAGE_TTL_SECONDS);
    expect(AI_USAGE_TTL_SECONDS).toBe(30 * 24 * 3600);
  });
});

describe('getAiUsageStats', () => {
  it('aggregates per feature / model with tokens, latency (non-cached) and cache-hit rate', async () => {
    const row = (o: Partial<Record<string, unknown>>) => ({ feature: 'a', model: 'm1', promptTokens: 10, completionTokens: 5, latencyMs: 100, cached: false, ok: true, ...o });
    await AiUsageLog.create([
      row({}),
      row({ latencyMs: 300 }),
      row({ cached: true, latencyMs: 0, promptTokens: 0, completionTokens: 0 }),
      row({ ok: false, error: 'HTTP 429' }),
      row({ feature: 'b', model: 'm2', latencyMs: 50, promptTokens: 7, completionTokens: 3 }),
    ]);
    // an old row outside the window
    await AiUsageLog.collection.insertOne({ feature: 'old', model: 'm1', promptTokens: 999, completionTokens: 999, latencyMs: 1, cached: false, ok: true, createdAt: new Date(Date.now() - 10 * 86_400_000) });

    const s = await getAiUsageStats(7);
    expect(s.sinceDays).toBe(7);
    expect(s.rows.map((r) => `${r.feature}/${r.model}`).sort()).toEqual(['a/m1', 'b/m2']);
    const a = s.rows.find((r) => r.feature === 'a')!;
    expect(a).toMatchObject({ calls: 4, okCalls: 3, errorCalls: 1, cachedCalls: 1, promptTokens: 30, completionTokens: 15 });
    expect(a.avgLatencyMs).toBeCloseTo((100 + 300 + 100) / 3, 0); // cached rows excluded
    expect(a.cacheHitRate).toBe(0.25);
    expect(s.totals).toMatchObject({ calls: 5, okCalls: 4, errorCalls: 1, cachedCalls: 1, promptTokens: 37, completionTokens: 18 });
    expect(s.totals.cacheHitRate).toBe(0.2);
    expect(s.byFeature.map((f) => f.feature)).toEqual(['a', 'b']);
    expect(s.byModel.map((m) => m.model)).toEqual(['m1', 'm2']);

    const wide = await getAiUsageStats(30);
    expect(wide.totals.calls).toBe(6);
  });

  it('returns zeros for an empty window and tolerates bad input', async () => {
    const s = await getAiUsageStats(-5);
    expect(s.sinceDays).toBe(7);
    expect(s.totals).toMatchObject({ calls: 0, avgLatencyMs: 0, cacheHitRate: 0 });
    expect(s.rows).toEqual([]);
  });
});

describe('aiJSON end-to-end through the real store', () => {
  const schema = z.object({ dish: z.string() });
  const opts = { feature: 'e2e', system: 'sys', prompt: 'prompt', schema };

  it('writes the cache, serves the second call from MongoDB and logs both', async () => {
    const { calls } = installFetch(() => chat('{"dish":"Khichdi"}', { prompt: 40, completion: 10 }));
    const first = await aiJSON(opts);
    const second = await aiJSON(opts);
    expect(first).toMatchObject({ data: { dish: 'Khichdi' }, cached: false });
    expect(second).toMatchObject({ data: { dish: 'Khichdi' }, cached: true, model: 'openai/gpt-oss-120b' });
    expect(calls).toHaveLength(1);
    expect(await AiCache.countDocuments()).toBe(1);
    const logs = await AiUsageLog.find({ feature: 'e2e' }).sort({ createdAt: 1 }).lean();
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ cached: false, ok: true, promptTokens: 40, completionTokens: 10 });
    expect(logs[1]).toMatchObject({ cached: true, ok: true });
    const stats = await getAiUsageStats(1);
    expect(stats.byFeature[0]).toMatchObject({ feature: 'e2e', calls: 2, cachedCalls: 1, cacheHitRate: 0.5 });
  });

  it('logs failed model attempts too', async () => {
    installFetch(() => new Response('{"error":{"message":"down"}}', { status: 500 }));
    await aiJSON({ ...opts, cache: false }).catch(() => undefined);
    const logs = await AiUsageLog.find({ feature: 'e2e' }).lean();
    expect(logs).toHaveLength(3); // one per model in the smart chain
    expect(logs.every((l) => l.ok === false && /500/.test(l.error ?? ''))).toBe(true);
    expect(new Set(logs.map((l) => l.model)).size).toBe(3);
  });
});
