import { createHash } from 'node:crypto';
import { connectDB } from '@/lib/db/connect';
import { RateLimit } from '@/models/RateLimit';

/**
 * MongoDB-backed SLIDING WINDOW COUNTER (serverless safe: in-memory counters do not survive across Vercel instances).
 *
 *   w     = floor(now / window)
 *   cur   = atomic upsert + $inc on bucket w            (1 round trip)
 *   prev  = bucket w-1                                   (1 round trip)
 *   est   = cur + prev * (1 - elapsedFractionOfWindow)   -> allowed while est <= limit
 *
 * O(1) per call. Bucket keys contain the window id, so Mongo's ~60 s TTL lag never skews a decision.
 * A denied attempt still counts ("consume on attempt"), so hammering a limit keeps it closed.
 * DB errors fail OPEN for ordinary rules and fail CLOSED for `auth:*` rules.
 */

let clock: () => number = () => Date.now();

/** Test hook: inject a clock (pass null to restore). */
export function setClock(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

export interface ConsumeSpec {
  rule: string;
  subject: string;
  limit: number;
  windowSec: number;
  failClosed?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec?: number;
  limit: number;
  resetSec: number;
}

function subjectHash(subject: string): string {
  return createHash('sha256').update(subject).digest('hex').slice(0, 20);
}

/** Seconds until the sliding estimate drops back to `limit` if no further requests arrive. */
export function retryAfterFor(cur: number, prev: number, limit: number, windowMs: number, elapsedMs: number): number {
  const f = elapsedMs / windowMs;
  let waitMs: number;
  if (cur <= limit && prev > 0) {
    const target = 1 - (limit - cur) / prev;
    waitMs = (Math.max(target, f) - f) * windowMs;
  } else {
    // wait for the next window: its "previous" bucket will be `cur`
    const fNext = Math.max(0, 1 - limit / Math.max(cur, 1));
    waitMs = windowMs - elapsedMs + fNext * windowMs;
  }
  return Math.min(Math.ceil(windowMs / 1000), Math.max(1, Math.ceil(waitMs / 1000)));
}

async function bump(key: string, expireAt: Date): Promise<number> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const doc = await RateLimit.findOneAndUpdate(
        { key },
        { $inc: { count: 1 }, $setOnInsert: { expireAt } },
        { upsert: true, new: true, projection: { count: 1 } }
      ).lean();
      return doc?.count ?? 1;
    } catch (err) {
      if ((err as { code?: number }).code === 11000 && attempt === 0) continue; // concurrent upsert race
      throw err;
    }
  }
  return 1;
}

export async function consume(spec: ConsumeSpec): Promise<RateLimitResult> {
  const windowMs = Math.max(1, spec.windowSec) * 1000;
  try {
    await connectDB();
    const now = clock();
    const w = Math.floor(now / windowMs);
    const base = `${spec.rule}|${subjectHash(spec.subject)}|`;
    const cur = await bump(`${base}${w}`, new Date((w + 2) * windowMs));
    const prevDoc = await RateLimit.findOne({ key: `${base}${w - 1}` }).select('count').lean();
    const prev = prevDoc?.count ?? 0;
    const elapsed = now - w * windowMs;
    const est = cur + prev * (1 - elapsed / windowMs);
    const allowed = est <= spec.limit;
    return {
      allowed,
      remaining: Math.max(0, Math.floor(spec.limit - est)),
      retryAfterSec: allowed ? undefined : retryAfterFor(cur, prev, spec.limit, windowMs, elapsed),
      limit: spec.limit,
      resetSec: Math.ceil((windowMs - elapsed) / 1000),
    };
  } catch (err) {
    console.error(`[rate-limit] ${spec.rule}: ${(err as Error).message}`);
    if (spec.failClosed) return { allowed: false, remaining: 0, retryAfterSec: 5, limit: spec.limit, resetSec: 5 };
    return { allowed: true, remaining: spec.limit, limit: spec.limit, resetSec: spec.windowSec };
  }
}

/**
 * Called by `apiHandler` when a route declares `rateLimit`. Signature is fixed (ARCHITECTURE section 6); the result is a
 * superset. Anonymous callers are limited per IP, signed-in callers per user.
 */
export async function checkRateLimit(
  rule: { key: string; limit: number; windowSec: number },
  ctx: { ip: string; userId?: string }
): Promise<{ allowed: boolean; remaining: number; retryAfterSec?: number; limit?: number; resetSec?: number }> {
  return consume({
    rule: rule.key,
    subject: ctx.userId ? `u:${ctx.userId}` : `ip:${ctx.ip}`,
    limit: rule.limit,
    windowSec: rule.windowSec,
    failClosed: rule.key.startsWith('auth:'),
  });
}
