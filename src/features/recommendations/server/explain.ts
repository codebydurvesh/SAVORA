/** Batched, cached AI explanations for the top picks. Template reasons are the deterministic fallback. */
import { aiJSON } from '@/lib/ai';
import { EXPLAIN_SYSTEM, explainPrompt } from '../lib/prompts';
import { recommend } from '../lib/recommender';
import { sanitizeText } from '../lib/text';
import { tasteSummary } from '../lib/taste';
import { explainAiSchema } from '../schemas';
import type { ExplainResponse } from '../types';
import { getModel, loadUserSignals } from './loader';

export async function runExplain(userId: string, recipeIds: string[]): Promise<ExplainResponse> {
  const now = Date.now();
  const [model, signals] = await Promise.all([getModel(now), loadUserSignals(userId, now)]);
  const ids = [...new Set(recipeIds)].filter((id) => model.recipes.has(id));
  const feed = recommend(model, signals, { mode: 'balanced', limit: 30, now }).items;
  const byId = new Map(feed.map((i) => [i.recipe._id, i]));

  // deterministic fallback text per recipe: the strongest reason chip, else a neutral line
  const template: Record<string, string> = {};
  for (const id of ids) {
    const r = model.recipes.get(id)!;
    template[id] = byId.get(id)?.reasons[0]?.text ?? `A ${r.category.toLowerCase()} you might enjoy`;
  }
  if (ids.length === 0) return { explanations: {}, meta: { engine: 'rules' } };

  const taste = tasteSummary(model, signals, now);
  try {
    const res = await aiJSON({
      feature: 'recommendations.explain',
      system: EXPLAIN_SYSTEM,
      prompt: explainPrompt({
        taste: { likedTitles: taste.likedTitles, topTerms: [...taste.topCuisines.map((c) => c.name), ...taste.topIngredients].slice(0, 6) },
        candidates: ids.map((id) => ({
          id,
          title: model.recipes.get(id)!.title,
          keyIngredients: (model.features.get(id)?.ingredients ?? []).filter((i) => !i.staple).slice(0, 5).map((i) => i.norm),
          reasonKinds: byId.get(id)?.reasons.map((r) => r.kind) ?? [],
        })),
      }),
      schema: explainAiSchema,
      tier: 'fast',
      temperature: 0.5,
      maxTokens: 1000, // reasoning tokens share this budget (seen live: 700 was exhausted by the repair call)
      cache: { ttlSec: 6 * 3600 },
      userId,
    });
    const allowed = new Set(ids); // indirect-injection guard: only ids we sent may come back
    const out: Record<string, string> = { ...template };
    let used = 0;
    for (const item of res.data.items) {
      if (!allowed.has(item.id)) continue;
      const text = sanitizeText(item.text, 160);
      if (text.length >= 3) {
        out[item.id] = text;
        used++;
      }
    }
    return { explanations: out, meta: { engine: used > 0 ? 'ai' : 'rules', model: res.model, cached: res.cached } };
  } catch {
    return { explanations: template, meta: { engine: 'rules' } };
  }
}
