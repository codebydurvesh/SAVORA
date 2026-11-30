import { z } from 'zod';
import { apiHandler, parseBody } from '@/lib/api';
import { inspectText } from '@/lib/security/waf';

export const runtime = 'nodejs';

const bodySchema = z.object({ text: z.string().max(2000), profile: z.enum(['strict', 'standard']).default('standard') }).strict();

/**
 * POST /api/security/inspect { text, profile? } - WAF playground: a dry run that never logs and never blocks.
 * `shield: 'off'` because the whole point is to paste attack strings into it. Admin only.
 */
export const POST = apiHandler(
  async (req) => {
    const { text, profile } = await parseBody(req, bodySchema);
    const r = inspectText(text, profile);
    return { score: r.score, threshold: r.threshold, blocked: r.blocked, category: r.category, matches: r.matches };
  },
  { auth: 'admin', shield: 'off', rateLimit: { key: 'security:inspect', limit: 30, windowSec: 60 } }
);
