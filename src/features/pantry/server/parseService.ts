/**
 * Quick-add parsing: rules first (`lib/quickAdd`), AI only for rows the rules could not resolve.
 *
 * AI branch guards, in order: configured? -> own tighter rate limit (`pantry:ai` 6/min, degrades to rules instead of 429)
 * -> prompt-injection score (only here, only for text > 30 chars: it is itself a Groq call) -> `aiJSON` (fast tier, temp 0,
 * 6 h cache, strict zod) -> every item goes back through the same resolver as the rules path.
 */
import { ApiError } from '@/lib/api';
import { AiUnavailableError, aiJSON, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { aiParseSchema } from '../schemas';
import { PARSE_SYSTEM, parsePrompt } from '../lib/prompts';
import { parseQuickAdd, rowFromAi } from '../lib/quickAdd';
import type { ParseResult, ParsedRow } from '../types';

export interface ParseTextOptions {
  text: string;
  useAi: boolean;
  userId: string;
  ip: string;
  path: string;
  now?: Date;
}

export async function parseText(opts: ParseTextOptions): Promise<ParseResult> {
  const now = opts.now ?? new Date();
  const base = parseQuickAdd(opts.text, now);
  let rows: ParsedRow[] = base.rows;
  const meta: ParseResult['meta'] = { engine: 'rules' };

  if (opts.useAi && base.needsAi) {
    if (!isAiConfigured()) {
      meta.fallbackReason = 'ai_unavailable';
    } else {
      const limit = await checkRateLimit({ key: 'pantry:ai', limit: 6, windowSec: 60 }, { ip: opts.ip, userId: opts.userId });
      if (!limit.allowed) {
        meta.fallbackReason = 'ai_rate_limited';
      } else {
        const low = base.rows.filter((r) => r.confidence === 'low');
        const sendAll = base.rows.length === 0 || (opts.text.length > 200 && !/[,;\n]/.test(opts.text));
        const fragment = (sendAll ? opts.text : [...low.map((r) => r.raw), ...base.unparsed].join('; ')).slice(0, 600);

        if (fragment.length > 30) {
          const guard = await scorePromptInjection(fragment);
          if (guard.flagged) {
            await logSecurityEvent({
              type: 'prompt_injection',
              severity: 'medium',
              ip: opts.ip,
              path: opts.path,
              payload: fragment.slice(0, 200),
              blocked: true,
              details: { feature: 'pantry.parse', score: guard.score },
            });
            throw new ApiError(400, 'That text looks like an instruction for the AI. Please just list the food items.');
          }
        }

        try {
          const res = await aiJSON({
            feature: 'pantry.parse',
            system: PARSE_SYSTEM,
            prompt: parsePrompt(fragment),
            schema: aiParseSchema,
            tier: 'fast',
            temperature: 0,
            // ~90 tokens per item plus hidden reasoning (gpt-oss counts it against the cap); a flat 700 truncated long lists
            maxTokens: Math.min(2400, Math.max(700, 400 + 90 * Math.min(40, fragment.split(/[;,\n]/).filter((p) => p.trim()).length))),
            cache: { ttlSec: 21_600 },
            userId: opts.userId,
          });
          const aiRows = res.data.items.map((it, i) => rowFromAi(it, now, 100 + i));
          if (aiRows.length > 0) {
            rows = [...(sendAll ? [] : base.rows.filter((r) => r.confidence !== 'low')), ...aiRows];
            meta.engine = 'ai';
            meta.aiRows = aiRows.length;
            meta.model = res.model;
            meta.cached = res.cached;
          }
        } catch (err) {
          if (!(err instanceof AiUnavailableError)) console.error('[pantry.parse] AI call failed:', err instanceof Error ? err.message : err);
          meta.fallbackReason = 'ai_unavailable';
        }
      }
    }
  }

  return { rows: rows.map((r, i) => ({ ...r, key: `r${i}` })), unparsed: meta.engine === 'ai' ? [] : base.unparsed, meta };
}
