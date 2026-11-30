import { apiHandler } from '@/lib/api';
import { evaluate } from '@/features/recommendations/lib/evaluate';
import { getModel } from '@/features/recommendations/server/loader';
import type { EvaluationResponse } from '@/features/recommendations/types';

export const runtime = 'nodejs';

const TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 5 * 60_000;
let memo: { at: number; value: EvaluationResponse } | null = null;

/** GET /api/recommendations/evaluate - offline leave-one-out comparison of the strategies (memoised 5 min per instance). */
export const GET = apiHandler(
  async (): Promise<EvaluationResponse> => {
    const now = Date.now();
    if (memo && now - memo.at < TTL_MS) return memo.value;
    const value = evaluate(await getModel(now), { now });
    memo = { at: now, value };
    return value;
  },
  { auth: 'required', rateLimit: { key: 'recommendations:eval', limit: 3, windowSec: 60 } }
);
