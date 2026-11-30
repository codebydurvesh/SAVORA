/**
 * With NO database connection the AI layer must keep working: cache and usage logging become no-ops, they never throw,
 * and they never sit through Mongoose's 10 s buffering timeout.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import mongoose from 'mongoose';
import { aiJSON, getAiUsageStats } from '@/lib/ai';
import { cacheGet, cacheSet, dbReady, logUsage } from '@/lib/ai/store';
import { blockFetch, chat, fastTuning, installFetch } from './helpers';

vi.mock('@/lib/db/connect', () => ({ connectDB: vi.fn(async () => Promise.reject(new Error('database is down'))) }));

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

describe('AI store without a database', () => {
  it('is disconnected in this file', () => {
    expect(mongoose.connection.readyState).toBe(0);
  });

  it('cache and logging degrade to no-ops, quickly and without throwing', async () => {
    const started = Date.now();
    expect(await dbReady()).toBe(false);
    expect(await cacheGet('k')).toBeNull();
    await expect(cacheSet('k', 'f', 'm', { a: 1 }, 60)).resolves.toBeUndefined();
    await expect(logUsage({ feature: 'f', model: 'm', ok: true })).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1500); // nowhere near the 10 s Mongoose buffer timeout
  });

  it('getAiUsageStats returns an empty report', async () => {
    const s = await getAiUsageStats(3);
    expect(s.totals.calls).toBe(0);
    expect(s.rows).toEqual([]);
  });

  it('aiJSON still works end to end without MongoDB', async () => {
    installFetch(() => chat('{"ok":true}'));
    const r = await aiJSON({ feature: 'offline', system: 's', prompt: 'p', schema: z.object({ ok: z.boolean() }) });
    expect(r).toEqual({ data: { ok: true }, model: 'openai/gpt-oss-120b', cached: false });
  });
});
