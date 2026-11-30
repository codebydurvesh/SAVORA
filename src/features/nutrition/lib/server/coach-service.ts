/**
 * Nutrition coach (SERVER-ONLY): rules always, AI phrasing when available.
 * Window = the last 7 COMPLETED days (the day before `end` and earlier), so the prompt - made of bucketed aggregates only -
 * is identical all day and the AiCache serves every later request.
 */
import { aiJSON } from '@/lib/ai';
import type { CoachResponse } from '../../types';
import { bucketCoachInput, coachRules, MIN_COACH_DAYS, type CoachInput } from '../coach-rules';
import { addDays } from '../dates';
import { COACH_FEATURE, COACH_SYSTEM, coachPrompt } from '../prompts';
import { coachOutput } from '../schemas';
import { rangeData } from './log-service';

const stripText = (s: string) => s.replace(/[<>*_`#]/g, '').replace(/\s+/g, ' ').trim();

export async function getCoach(userId: string, end: string): Promise<CoachResponse> {
  const completedEnd = addDays(end, -1);
  const { series, targets, weightKg, goal } = await rangeData(userId, completedEnd, 7);
  const input: CoachInput = {
    days: series,
    calorieTarget: targets.calories,
    macroTargets: { proteinG: targets.proteinG, carbsG: targets.carbsG, fatG: targets.fatG },
    weightKg,
    goal,
  };
  const insights = coachRules(input);
  const loggedDays = series.filter((d) => d.logged).length;
  const base = { insights, basedOnDays: loggedDays };

  if (loggedDays < MIN_COACH_DAYS) return { ...base, ai: null, meta: { engine: 'rules', reason: 'not_enough_data' } };

  try {
    const res = await aiJSON({
      feature: COACH_FEATURE,
      system: COACH_SYSTEM,
      prompt: coachPrompt(bucketCoachInput(input, end)),
      schema: coachOutput,
      tier: 'fast',
      temperature: 0.4,
      maxTokens: 700,
      cache: { ttlSec: 6 * 3600 },
      userId,
    });
    const d = res.data;
    return {
      ...base,
      ai: { headline: stripText(d.headline), paragraph: stripText(d.paragraph), tips: d.tips.slice(0, 3).map(stripText) },
      meta: { engine: 'ai', model: res.model, cached: res.cached },
    };
  } catch {
    // AiUnavailableError or any provider problem: the rule-based insights are the answer.
    return { ...base, ai: null, meta: { engine: 'rules', reason: 'unavailable' } };
  }
}
