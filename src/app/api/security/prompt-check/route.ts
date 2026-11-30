import { z } from 'zod';
import { apiHandler, parseBody } from '@/lib/api';
import { logSecurityEvent } from '@/lib/security/audit';
import { guardPrompt } from '@/lib/security/prompt-guard';

export const runtime = 'nodejs';

const bodySchema = z.object({ text: z.string().min(1).max(4000), useModel: z.boolean().optional() }).strict();

/**
 * POST /api/security/prompt-check { text, useModel? } -> `{ allowed, score, source, reasons }`.
 * Heuristic layer only unless `useModel` (so test traffic never burns Groq quota). Flagged text is logged as `prompt_injection`.
 */
export const POST = apiHandler(
  async (req, { user, ip, requestId }) => {
    const { text, useModel } = await parseBody(req, bodySchema);
    const result = await guardPrompt(text, { useModel });
    if (!result.allowed) {
      await logSecurityEvent({
        type: 'prompt_injection',
        severity: 'medium',
        ip,
        path: '/api/security/prompt-check',
        method: 'POST',
        userId: user!.id,
        payload: text.slice(0, 200),
        blocked: true,
        requestId,
        details: { source: result.source, score: result.score, reasons: result.reasons },
      });
    }
    return result;
  },
  { auth: 'required', rateLimit: { key: 'security:prompt', limit: 20, windowSec: 60 } }
);
