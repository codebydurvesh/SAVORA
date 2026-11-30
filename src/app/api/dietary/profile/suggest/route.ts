import { z } from 'zod';
import { AiUnavailableError, aiJSON, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { ApiError, apiHandler, parseBody } from '@/lib/api';
import { logSecurityEvent } from '@/lib/security/audit';
import { ProfilePatchSchema } from '@/features/dietary/lib/profile';
import type { ProfilePatch } from '@/features/dietary/lib/profile';
import { extractProfileFromText } from '@/features/dietary/lib/profile-text';
import { AiProfileSchema, PROFILE_AI, PROFILE_SYSTEM_PROMPT, profileUserPrompt } from '@/features/dietary/lib/prompts';

export const runtime = 'nodejs';
export const maxDuration = 60;

const Body = z.object({ text: z.string().trim().min(10, 'Tell us a bit more').max(600, 'Keep it under 600 characters') }).strict();

const union = (a: string[] | undefined, b: string[] | undefined) => Array.from(new Set([...(a ?? []), ...(b ?? [])]));

/**
 * POST /api/dietary/profile/suggest - "describe yourself" -> a profile SUGGESTION (never saved here; the wizard shows it for review).
 * The rule extractor always runs; the LLM (when configured) refines it. Allergens / intolerances / dislikes are unioned, the
 * LLM only fills scalar fields the rules did not find, and the result is re-validated by the strict profile schema.
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const { text } = await parseBody(req, Body);
    const rules = extractProfileFromText(text);
    let patch: ProfilePatch = rules.patch;
    let meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; aiSkippedBecause?: string } = { engine: 'rules' };

    if (!isAiConfigured()) {
      meta = { engine: 'rules', aiSkippedBecause: 'ai_not_configured' };
    } else {
      const guard = await scorePromptInjection(text);
      if (guard.flagged) {
        await logSecurityEvent({
          type: 'prompt_injection',
          severity: 'medium',
          ip,
          path: '/api/dietary/profile/suggest',
          userAgent: req.headers.get('user-agent') ?? undefined,
          payload: text.slice(0, 200),
          blocked: true,
          details: { score: guard.score },
        });
        throw new ApiError(400, 'This text looks like a prompt-injection attempt and was not processed.');
      }
      try {
        const ai = await aiJSON({ ...PROFILE_AI, system: PROFILE_SYSTEM_PROMPT, prompt: profileUserPrompt(text), schema: AiProfileSchema, userId: user!.id });
        const merged = {
          ...ai.data.profile,
          ...rules.patch,
          allergens: union(rules.patch.allergens, ai.data.profile.allergens),
          intolerances: union(rules.patch.intolerances, ai.data.profile.intolerances),
          dislikedIngredients: union(rules.patch.dislikedIngredients, ai.data.profile.dislikedIngredients),
          cuisinePreferences: union(rules.patch.cuisinePreferences, ai.data.profile.cuisinePreferences),
        };
        // drop empty arrays and null placeholders, then re-validate everything with the strict schema
        const compact = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));
        const checked = ProfilePatchSchema.safeParse(compact);
        if (checked.success) patch = checked.data;
        meta = { engine: 'ai', model: ai.model, cached: ai.cached };
      } catch (err) {
        if (!(err instanceof AiUnavailableError)) throw err;
        meta = { engine: 'rules', aiSkippedBecause: 'ai_unavailable' };
      }
    }
    return { suggestion: patch, matched: rules.matched, meta };
  },
  { auth: 'required', rateLimit: { key: 'dietary:ai', limit: 10, windowSec: 60 } }
);
