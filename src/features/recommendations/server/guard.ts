/** Prompt-injection screening for free text sent to an LLM route (ARCH section 8). */
import { ApiError } from '@/lib/api';
import { scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';

/**
 * Texts longer than 30 characters go through Prompt Guard. A flagged text is rejected with 400 and recorded as a
 * `prompt_injection` security event. The classifier fails open (an outage never blocks the feature).
 */
export async function guardFreeText(
  text: string,
  ctx: { ip: string; path: string; userAgent?: string; email?: string }
): Promise<void> {
  const t = text.trim();
  if (t.length <= 30) return;
  const verdict = await scorePromptInjection(t);
  if (!verdict.flagged) return;
  await logSecurityEvent({
    type: 'prompt_injection',
    severity: 'medium',
    ip: ctx.ip,
    path: ctx.path,
    userAgent: ctx.userAgent,
    email: ctx.email,
    payload: t.slice(0, 200),
    blocked: true,
    details: { score: verdict.score, feature: 'recommendations' },
  });
  throw new ApiError(400, 'That request looks like an attempt to manipulate the AI, so it was blocked.');
}
