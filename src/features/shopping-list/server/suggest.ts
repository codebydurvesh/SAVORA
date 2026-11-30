import { ApiError } from '@/lib/api';
import { AiUnavailableError, aiJSON, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { checkDiet, detectAllergens, type DietId } from '@/lib/food';
import { logSecurityEvent } from '@/lib/security/audit';
import { mergeSuggestions, ruleSuggestions, type Suggestion } from '../lib/suggestions';
import { SUGGEST_SYSTEM, buildSuggestPrompt, suggestionsSchema } from '../lib/prompts';
import type { SuggestionsResponse } from '../types';
import { loadPantryRows, loadProfile, loadRecipeTexts } from './loaders';
import { loadOwned } from './service';

const CACHE_TTL_SEC = 6 * 60 * 60;

/** Allergen / diet safety net applied to EVERY suggestion (rule or AI). */
function safe(name: string, allergens: string[], diet: string): boolean {
  try {
    if (allergens.length && detectAllergens([name]).allergens.some((a) => allergens.includes(a))) return false;
    if (diet && diet !== 'none' && !checkDiet([name], diet as DietId).compliant) return false;
  } catch {
    /* a failing safety check must not take the endpoint down; the AI prompt already carries the constraints */
  }
  return true;
}

export interface SuggestCaller {
  userId: string;
  ip: string;
  path: string;
  userAgent?: string;
}

/**
 * "Did you forget?": deterministic rules always run; the LLM (fast tier, cached) tops them up. Everything is
 * de-duplicated against the list and the pantry and checked against the user's allergens / diet.
 */
export async function suggestForList(listId: string, who: SuggestCaller, opts: { refresh?: boolean } = {}): Promise<SuggestionsResponse> {
  const doc = await loadOwned(who.userId, listId);
  const recipeIds = (doc.source?.recipes ?? []).map(String).slice(0, 12);
  const [texts, pantry, { profile }] = await Promise.all([loadRecipeTexts(recipeIds), loadPantryRows(who.userId), loadProfile(who.userId)]);
  const now = Date.now();
  const pantryNames = pantry.filter((p) => new Date(p.expiresAt).getTime() > now).map((p) => p.name);
  const listNames = doc.items.map((i) => i.name);
  const allergens = (profile?.allergens ?? []) as string[];
  const diet = profile?.dietType ?? 'none';

  const rules = ruleSuggestions({ titles: texts.titles, steps: texts.steps, listNames, pantryNames });
  let ai: Suggestion[] = [];
  let meta: SuggestionsResponse['meta'] = { engine: 'rules' };

  if (isAiConfigured()) {
    // third-party text (recipe titles / ingredient names / the user's own notes) goes into the prompt: screen it first
    const scan = [...texts.titles, ...listNames, ...doc.items.map((i) => i.notes ?? '')].filter(Boolean).join(' ; ').slice(0, 1500);
    if (scan.length > 30) {
      const g = await scorePromptInjection(scan);
      if (g.flagged) {
        await logSecurityEvent({
          type: 'prompt_injection',
          severity: 'medium',
          ip: who.ip,
          path: who.path,
          userAgent: who.userAgent,
          payload: scan.slice(0, 200),
          blocked: true,
          details: { feature: 'shopping-list', score: g.score },
        });
        throw new ApiError(400, 'Some text on this list looks like an instruction to the AI, so suggestions are unavailable.');
      }
    }
    try {
      const res = await aiJSON({
        feature: 'shopping-list.suggest',
        system: SUGGEST_SYSTEM,
        prompt: buildSuggestPrompt({ diet, allergens, dishes: texts.titles, onList: listNames, inPantry: pantryNames }),
        schema: suggestionsSchema,
        tier: 'fast',
        temperature: 0.3,
        maxTokens: 900, // reasoning tokens share the cap (a 500 cap was hit exactly in a live call)
        cache: opts.refresh ? false : { ttlSec: CACHE_TTL_SEC },
        userId: who.userId,
      });
      ai = res.data.suggestions.map((s) => ({ name: s.name, reason: s.reason, category: s.category, confidence: s.confidence, origin: 'ai' as const }));
      meta = { engine: 'ai', model: res.model, cached: res.cached };
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) console.error('[shopping-list] AI suggestions failed, using rules:', err instanceof Error ? err.message : err);
    }
  }

  const merged = mergeSuggestions([rules, ai], [...listNames, ...pantryNames]).filter((s) => safe(s.name, allergens, diet));
  return { suggestions: merged, meta };
}
