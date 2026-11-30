/**
 * Persistence for the AI layer: response cache (AiCache), usage log (AiUsageLog) and the admin stats query.
 *
 * Everything here is BEST-EFFORT: an unavailable database must never break an AI call. Rules:
 *  - never touch Mongo unless the connection is `connected` (readyState 1) - with buffering enabled a query on a
 *    dead connection would hang for 10 s before failing, and try/catch would not give that time back;
 *  - if we are not connected, try `connectDB()` at most once per 30 s, and give it only 3 s;
 *  - usage rows hold metadata only (feature, model, token counts, latency, a sanitised error string) - never prompts
 *    or responses.
 */
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { connectDB } from '@/lib/db/connect';
import { AiCache } from '@/models/AiCache';
import { AiUsageLog } from '@/models/AiUsageLog';
import { MAX_CACHE_TTL_SEC } from './config';
import { sanitizeError } from './errors';

let lastConnectFailure = 0;

/** True when Mongo is usable right now. */
export async function dbReady(): Promise<boolean> {
  if (mongoose.connection.readyState === 1) return true;
  if (Date.now() - lastConnectFailure < 30_000) return false;
  try {
    await Promise.race([
      connectDB(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('db connect timeout')), 3000)),
    ]);
  } catch {
    lastConnectFailure = Date.now();
    return false;
  }
  return (mongoose.connection.readyState as number) === 1;
}

// ------------------------------------------------------------------------------------------------
// Cache
// ------------------------------------------------------------------------------------------------

/** sha256 over feature | tier | system | prompt | schema description (field separator is a NUL byte). */
export function cacheKey(parts: { feature: string; tier: string; system: string; prompt: string; schemaDesc: string }): string {
  return createHash('sha256')
    .update([parts.feature, parts.tier, parts.system, parts.prompt, parts.schemaDesc].join('\u0000'))
    .digest('hex');
}

export async function cacheGet(key: string): Promise<{ response: unknown; model: string } | null> {
  try {
    if (!(await dbReady())) return null;
    // The TTL monitor only runs about once a minute, so also check expiry ourselves.
    const doc = await AiCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean();
    return doc ? { response: doc.response, model: doc.model ?? '' } : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, feature: string, model: string, response: unknown, ttlSec: number): Promise<void> {
  try {
    if (!(await dbReady())) return;
    const ttl = Math.min(Math.max(1, Math.floor(ttlSec) || 1), MAX_CACHE_TTL_SEC);
    await AiCache.findOneAndUpdate(
      { key },
      { $set: { feature, model, response, expiresAt: new Date(Date.now() + ttl * 1000) } },
      { upsert: true }
    );
  } catch {
    /* cache is an optimisation only */
  }
}

// ------------------------------------------------------------------------------------------------
// Usage log
// ------------------------------------------------------------------------------------------------

export interface UsageEntry {
  feature: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
  cached?: boolean;
  ok: boolean;
  error?: unknown;
  userId?: string;
}

export async function logUsage(e: UsageEntry): Promise<void> {
  try {
    if (!(await dbReady())) return;
    await AiUsageLog.create({
      feature: e.feature,
      model: e.model,
      promptTokens: e.promptTokens ?? 0,
      completionTokens: e.completionTokens ?? 0,
      latencyMs: Math.max(0, Math.round(e.latencyMs ?? 0)),
      cached: e.cached ?? false,
      ok: e.ok,
      error: e.error ? sanitizeError(e.error, 300) : undefined,
      userId: e.userId,
    });
  } catch {
    /* logging must never break a request */
  }
}

// ------------------------------------------------------------------------------------------------
// Stats for the admin dashboard
// ------------------------------------------------------------------------------------------------

export interface AiUsageRow {
  feature: string;
  model: string;
  /** All logged rows (one per call / failed attempt). */
  calls: number;
  okCalls: number;
  errorCalls: number;
  cachedCalls: number;
  promptTokens: number;
  completionTokens: number;
  /** Average latency of NON-cached rows, ms. */
  avgLatencyMs: number;
  /** cachedCalls / calls (0-1). */
  cacheHitRate: number;
}

export interface AiUsageStats {
  sinceDays: number;
  since: Date;
  totals: Omit<AiUsageRow, 'feature' | 'model'>;
  byFeature: Omit<AiUsageRow, 'model'>[];
  byModel: Omit<AiUsageRow, 'feature'>[];
  rows: AiUsageRow[];
}

type Acc = Omit<AiUsageRow, 'feature' | 'model' | 'avgLatencyMs' | 'cacheHitRate'> & { liveCalls: number; latencySum: number };
const emptyAcc = (): Acc => ({ calls: 0, okCalls: 0, errorCalls: 0, cachedCalls: 0, promptTokens: 0, completionTokens: 0, liveCalls: 0, latencySum: 0 });
const addAcc = (a: Acc, b: Acc): Acc => ({
  calls: a.calls + b.calls,
  okCalls: a.okCalls + b.okCalls,
  errorCalls: a.errorCalls + b.errorCalls,
  cachedCalls: a.cachedCalls + b.cachedCalls,
  promptTokens: a.promptTokens + b.promptTokens,
  completionTokens: a.completionTokens + b.completionTokens,
  liveCalls: a.liveCalls + b.liveCalls,
  latencySum: a.latencySum + b.latencySum,
});
const finish = (a: Acc) => ({
  calls: a.calls,
  okCalls: a.okCalls,
  errorCalls: a.errorCalls,
  cachedCalls: a.cachedCalls,
  promptTokens: a.promptTokens,
  completionTokens: a.completionTokens,
  avgLatencyMs: a.liveCalls ? Math.round(a.latencySum / a.liveCalls) : 0,
  cacheHitRate: a.calls ? Math.round((a.cachedCalls / a.calls) * 1000) / 1000 : 0,
});

/** Aggregate usage over the last `sinceDays` days (default 7): per feature/model counts, tokens, latency, cache-hit rate. */
export async function getAiUsageStats(sinceDays = 7): Promise<AiUsageStats> {
  const days = Number.isFinite(sinceDays) && sinceDays > 0 ? Math.min(sinceDays, 365) : 7;
  const since = new Date(Date.now() - days * 86_400_000);
  const rowsRaw: { _id: { feature: string; model: string }; calls: number; okCalls: number; cachedCalls: number; promptTokens: number; completionTokens: number; liveCalls: number; latencySum: number }[] =
    (await dbReady())
      ? await AiUsageLog.aggregate([
          { $match: { createdAt: { $gte: since } } },
          {
            $group: {
              _id: { feature: '$feature', model: '$model' },
              calls: { $sum: 1 },
              okCalls: { $sum: { $cond: ['$ok', 1, 0] } },
              cachedCalls: { $sum: { $cond: ['$cached', 1, 0] } },
              promptTokens: { $sum: '$promptTokens' },
              completionTokens: { $sum: '$completionTokens' },
              liveCalls: { $sum: { $cond: ['$cached', 0, 1] } },
              latencySum: { $sum: { $cond: ['$cached', 0, '$latencyMs'] } },
            },
          },
          { $sort: { calls: -1 } },
        ])
      : [];

  const rows: AiUsageRow[] = [];
  const features = new Map<string, Acc>();
  const models = new Map<string, Acc>();
  let totals = emptyAcc();
  for (const r of rowsRaw) {
    const acc: Acc = {
      calls: r.calls,
      okCalls: r.okCalls,
      errorCalls: r.calls - r.okCalls,
      cachedCalls: r.cachedCalls,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens,
      liveCalls: r.liveCalls,
      latencySum: r.latencySum,
    };
    rows.push({ feature: r._id.feature, model: r._id.model, ...finish(acc) });
    features.set(r._id.feature, addAcc(features.get(r._id.feature) ?? emptyAcc(), acc));
    models.set(r._id.model, addAcc(models.get(r._id.model) ?? emptyAcc(), acc));
    totals = addAcc(totals, acc);
  }
  return {
    sinceDays: days,
    since,
    totals: finish(totals),
    byFeature: [...features.entries()].map(([feature, a]) => ({ feature, ...finish(a) })).sort((a, b) => b.calls - a.calls),
    byModel: [...models.entries()].map(([model, a]) => ({ model, ...finish(a) })).sort((a, b) => b.calls - a.calls),
    rows,
  };
}
