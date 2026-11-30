import { z } from 'zod';
import { AiUnavailableError, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { ApiError, apiHandler, parseBody } from '@/lib/api';
import { logSecurityEvent } from '@/lib/security/audit';
import { mergeAiFindings } from '@/features/dietary/lib/ai-merge';
import { loadProfile } from '@/features/dietary/server/queries';
import { aiOpinion, assembleResult, persistScan, ruleScan, shouldUseAi } from '@/features/dietary/server/scan';
import type { ScanResult } from '@/features/dietary/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const Body = z
  .object({
    text: z.string().trim().min(20, 'Paste at least a few ingredients').max(4000, 'Labels are limited to 4000 characters'),
    /** ask for the AI second opinion even when the rules understand the label */
    deep: z.boolean().default(false),
    save: z.boolean().default(true),
  })
  .strict();

/**
 * POST /api/dietary/scan-label - allergens, additives, diet compliance and a personal verdict for a pasted label.
 * Rules always run. The AI second opinion runs only for `deep` scans or when the rules recognise < 75% of the label; it can
 * only add / reinforce findings and every finding must quote the label (see lib/ai-merge.ts). Auth required (may call the LLM).
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, Body);
    const profile = await loadProfile(user!.id);

    const rs = ruleScan(body.text);
    if (rs.items.length === 0 && rs.statements.length === 0) throw new ApiError(400, 'Could not find any ingredients in that text');

    let findings = rs.findings;
    let meta: ScanResult['meta'] = { engine: 'rules' };
    let unclear: string[] = [];

    if (!shouldUseAi(rs, body.deep)) {
      meta = { engine: 'rules', aiSkippedBecause: 'rules_confident' };
    } else if (!isAiConfigured()) {
      meta = { engine: 'rules', aiSkippedBecause: 'ai_not_configured' };
    } else {
      // Prompt-injection gate (ARCHITECTURE section 8): the label is untrusted free text headed for an LLM.
      const guard = await scorePromptInjection(rs.text);
      if (guard.flagged) {
        await logSecurityEvent({
          type: 'prompt_injection',
          severity: 'medium',
          ip,
          path: '/api/dietary/scan-label',
          userAgent: req.headers.get('user-agent') ?? undefined,
          payload: rs.text.slice(0, 200),
          blocked: true,
          details: { score: guard.score },
        });
        throw new ApiError(400, 'This text looks like a prompt-injection attempt and was not processed.');
      }
      try {
        const ai = await aiOpinion(rs.text, user!.id);
        findings = mergeAiFindings(findings, ai.output.findings, rs.text).findings;
        unclear = ai.output.unclearIngredients;
        meta = { engine: 'ai', model: ai.model, cached: ai.cached };
      } catch (err) {
        if (!(err instanceof AiUnavailableError)) throw err;
        meta = { engine: 'rules', aiSkippedBecause: 'ai_unavailable' };
      }
    }

    const result = assembleResult(rs, findings, profile, meta, unclear);
    if (body.save) result.scanId = await persistScan(user!.id, rs, result);
    return result;
  },
  { auth: 'required', rateLimit: { key: 'dietary:ai', limit: 10, windowSec: 60 } }
);
