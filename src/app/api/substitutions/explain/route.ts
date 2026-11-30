import { ApiError, apiHandler, getClientIp, parseBody } from '@/lib/api';
import { scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';
import { explainPairs } from '@/features/substitutions/lib/explain';
import { explainBodySchema } from '@/features/substitutions/lib/schemas';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/substitutions/explain  { swaps: [{ from, to, context? }] }  (1-8 pairs, login required)
 * ONE batched AI call for the pairs that are not already known (static text or stored per-pair cache); rule-based fallback.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, explainBodySchema);
    const joined = body.swaps.map((s) => `${s.from} ${s.to}`).join(' ');
    if (joined.length > 30) {
      const guard = await scorePromptInjection(joined);
      if (guard.flagged) {
        await logSecurityEvent({
          type: 'prompt_injection',
          severity: 'medium',
          ip: getClientIp(req),
          path: '/api/substitutions/explain',
          payload: joined.slice(0, 120),
          blocked: true,
          details: { score: guard.score },
        });
        throw new ApiError(400, 'That text looks like an instruction, not ingredient names.');
      }
    }
    const result = await explainPairs(body.swaps, user!.id);
    const engines = new Set(result.items.map((i) => i.engine));
    return {
      items: result.items,
      meta: { engine: engines.has('ai') ? 'ai' : 'rules', ...(result.model ? { model: result.model } : {}), aiCalls: result.calledAi ? 1 : 0 },
    };
  },
  { auth: 'required', rateLimit: { key: 'subs:ai', limit: 12, windowSec: 60 } }
);
