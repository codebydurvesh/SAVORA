import { z } from 'zod';
import { apiHandler, parseQuery } from '@/lib/api';
import { getAiUsageStats, isAiConfigured } from '@/lib/ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({ hours: z.coerce.number().int().min(1).max(24 * 30).default(24) });

/** GET /api/security/ai-usage - Groq usage from `getAiUsageStats` (FOUND), reshaped for the dashboard. Admin only. */
export const GET = apiHandler(
  async (req) => {
    const { hours } = parseQuery(req, querySchema);
    const stats = await getAiUsageStats(Math.max(1, Math.ceil(hours / 24)));
    const { totals } = stats;
    return {
      configured: isAiConfigured(),
      sinceDays: stats.sinceDays,
      totals: { ...totals, tokens: totals.promptTokens + totals.completionTokens },
      byFeature: stats.byFeature,
      byModel: stats.byModel,
      cacheHitRate: totals.cacheHitRate,
      errorRate: totals.calls ? Math.round((totals.errorCalls / totals.calls) * 1000) / 1000 : 0,
      avgLatencyMs: totals.avgLatencyMs,
    };
  },
  { auth: 'admin', rateLimit: { key: 'security:read', limit: 60, windowSec: 60 } }
);
