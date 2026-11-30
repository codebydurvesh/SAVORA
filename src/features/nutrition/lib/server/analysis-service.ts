/**
 * Server-side analysis helpers (SERVER-ONLY: imports `@/lib/ai` and Mongoose models).
 *  - analyzeRecipeById:   rules analysis of a stored recipe (re-parsed from its ingredient lines)
 *  - enhanceEntries:      rules first, then validated AI estimates for the unknown lines only
 */
import { ApiError } from '@/lib/api';
import { aiJSON, scorePromptInjection } from '@/lib/ai';
import { isVolumeUnit } from '@/lib/food';
import { logSecurityEvent } from '@/lib/security/audit';
import { Recipe } from '@/models/Recipe';
import type { AiEstimate, NutritionAnalysis, RecipeSummary } from '../../types';
import { validateEstimates, type ExpectedLine } from '../ai-estimates';
import { buildAnalysis, parseRecipeEntries, type Entry } from '../analyzer';
import { ESTIMATE_FEATURE, ESTIMATE_SYSTEM, estimatePrompt } from '../prompts';
import { estimateOutput } from '../schemas';

export const MAX_AI_LINES = 12;

export interface LoadedRecipe {
  summary: RecipeSummary;
  entries: Entry[];
  category?: string;
}

export async function loadRecipeEntries(id: string): Promise<LoadedRecipe> {
  const r = await Recipe.findById(id).select('title servings category image ingredients').lean();
  if (!r) throw new ApiError(404, 'Recipe not found');
  return {
    summary: { _id: String(r._id), title: r.title, servings: r.servings || 1, category: r.category, image: r.image ? { url: r.image.url } : undefined },
    entries: parseRecipeEntries(r.ingredients),
    category: r.category,
  };
}

export async function analyzeRecipeById(id: string, servings?: number) {
  const { summary, entries, category } = await loadRecipeEntries(id);
  const analysis = buildAnalysis(entries, { servings: servings ?? summary.servings, category });
  return { ...analysis, recipe: summary };
}

interface EnhanceContext {
  servings: unknown;
  category?: unknown;
  userId: string;
  ip: string;
  path: string;
}

/** Rules analysis, then AI estimates for the unknown lines. Never throws for AI problems (falls back to rules). */
export async function enhanceEntries(entries: Entry[], ctx: EnhanceContext): Promise<NutritionAnalysis> {
  const rules = buildAnalysis(entries, { servings: ctx.servings, category: ctx.category });

  const expected: ExpectedLine[] = [];
  rules.items.forEach((item, index) => {
    if (item.status !== 'unknown' || expected.length >= MAX_AI_LINES) return;
    const { grams: known, unit } = entries[index].parsed;
    // toGrams() treats a volume of an UNKNOWN food as water (1 g/ml): "1 cup quinoa flour" would be forced to 240 g and
    // "2 tbsp powder" to 30 g. Only trust grams that came from a mass / count unit; for volumes let the model apply a density.
    expected.push({ index, text: item.raw, knownGrams: known !== null && known > 0 && !isVolumeUnit(unit) ? known : null });
  });
  if (expected.length === 0) return { ...rules, meta: { engine: 'rules', aiSkipped: 'no_unknowns' } };

  // User-authored text goes to the model: screen it first (lines over 30 characters in total).
  const joined = expected.map((e) => e.text).join('\n');
  if (joined.length > 30) {
    const guard = await scorePromptInjection(joined);
    if (guard.flagged) {
      await logSecurityEvent({
        type: 'prompt_injection',
        severity: 'medium',
        ip: ctx.ip,
        path: ctx.path,
        payload: joined.slice(0, 200),
        blocked: true,
        details: { feature: 'nutrition', score: guard.score },
      });
      throw new ApiError(400, 'That text looks like an instruction rather than an ingredient list.');
    }
  }

  try {
    const res = await aiJSON({
      feature: ESTIMATE_FEATURE,
      system: ESTIMATE_SYSTEM,
      prompt: estimatePrompt(expected),
      schema: estimateOutput,
      tier: 'fast',
      temperature: 0.1,
      // ~100 tokens per estimated line plus hidden reasoning (gpt-oss counts it): a flat 900 truncated lists of 7+ unknown lines.
      maxTokens: Math.min(2600, 500 + 150 * expected.length),
      cache: { ttlSec: 7 * 86400 },
      userId: ctx.userId,
    });
    const { accepted } = validateEstimates(res.data.items, expected);
    if (accepted.length === 0) return { ...rules, meta: { engine: 'rules', aiSkipped: 'rejected' } };
    const ai = new Map<number, AiEstimate>(accepted.map((a) => [a.index, a]));
    return buildAnalysis(entries, {
      servings: ctx.servings,
      category: ctx.category,
      ai,
      meta: { engine: 'ai', model: res.model, cached: res.cached, aiItems: accepted.length },
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // AiUnavailableError (no key / quota / all models failed) or any provider hiccup: the rules result still stands.
    return { ...rules, meta: { engine: 'rules', aiSkipped: 'unavailable' } };
  }
}
