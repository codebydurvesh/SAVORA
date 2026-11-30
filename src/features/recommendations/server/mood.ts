/** Mood search orchestration: AI parse (fast tier, cached 6 h) merged with the rule parser, then deterministic ranking. */
import { AiUnavailableError, aiJSON } from '@/lib/ai';
import { describeFilters, mergeFilters, parseMoodRules } from '../lib/moodParser';
import { rankByMood } from '../lib/moodRank';
import { MOOD_SYSTEM, moodPrompt } from '../lib/prompts';
import { moodFiltersAiSchema } from '../schemas';
import type { MoodFilters, MoodResponse } from '../types';
import { getModel, loadUserSignals } from './loader';

export interface MoodParse {
  filters: MoodFilters;
  engine: 'ai' | 'rules';
  model?: string;
  cached?: boolean;
}

/** Free text -> filters. Any AI failure silently falls back to the rule parser. */
export async function parseCraving(query: string, userId: string): Promise<MoodParse> {
  const rules = parseMoodRules(query);
  try {
    const res = await aiJSON({
      feature: 'recommendations.mood',
      system: MOOD_SYSTEM,
      prompt: moodPrompt(query),
      schema: moodFiltersAiSchema,
      tier: 'fast',
      temperature: 0.1,
      maxTokens: 600,
      cache: { ttlSec: 6 * 3600 },
      userId,
    });
    return { filters: mergeFilters(res.data as MoodFilters, rules), engine: 'ai', model: res.model, cached: res.cached };
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) console.error('[recommendations] mood parse failed, using rules:', (err as Error)?.message);
    return { filters: rules, engine: 'rules' };
  }
}

export async function runMood(
  userId: string,
  input: { query?: string; filters?: MoodFilters; limit?: number }
): Promise<MoodResponse> {
  const now = Date.now();
  let parse: MoodParse;
  if (input.filters) parse = { filters: input.filters, engine: 'rules' }; // chip edit: no AI call
  else parse = await parseCraving(input.query ?? '', userId);

  const [model, signals] = await Promise.all([getModel(now), loadUserSignals(userId, now)]);
  const ranked = rankByMood(model, signals, parse.filters, { limit: input.limit ?? 12, now });
  const f: MoodFilters = { ...parse.filters, summary: describeFilters(parse.filters) };
  return {
    items: ranked.items,
    parsed: f,
    interpretation: f.summary || 'Showing picks for you',
    meta: { engine: parse.engine, model: parse.model, cached: parse.cached, relaxed: ranked.relaxed },
  };
}
