/**
 * Cooking-context inference. `Recipe.category` has no "baking" value, so the context is inferred from the
 * ingredient list (leaveners, flour + sugar + egg/butter) and the step text, with a small category prior.
 *
 * score = { baking: 0, cooking: 0.5, raw: 0, frying: 0 }
 *   leavener present (baking powder / soda, yeast, cream of tartar)   baking +3
 *   flour + sugar + (egg | butter)                                    baking +1.5
 *   each step keyword hit (caps 4/3/2/3)                              +1 per hit (x2 for steps that mention the ingredient)
 *   category prior                                                    Dessert baking +1, Beverage raw +2, Breakfast baking +0.5,
 *                                                                     Dinner/Lunch cooking +1, Snack frying +0.5
 * argmax wins, ties go to "cooking". O(S * K) for S steps and K keyword patterns.
 */
import type { Context } from '../types';

const BAKING_RE = /\b(bake|baked|baking|oven|preheat|knead|proof|proving|batter|loaf|cake tin|muffin|cookie|biscuit dough)\b/g;
const FRYING_RE = /\b(deep[- ]?fry|deep fried|fry|fried|frying|sizzle|sizzling|tadka|tempering|temper|shallow[- ]?fry|crisp)\b/g;
const RAW_RE = /\b(blend|blended|smoothie|toss|salad|dressing|chill|chilled|no[- ]?cook|serve cold|assemble|drizzle)\b/g;
const COOKING_RE = /\b(simmer|boil|saute|sauté|stir|roast|curry|stew|braise|steam|pressure cook|cook)\b/g;

const LEAVENERS = /\b(baking powder|baking soda|bicarb|bicarbonate|yeast|cream of tartar)\b/;

export interface ContextInput {
  category?: string;
  steps?: { instruction: string }[];
  ingredients?: { name: string }[];
  /** the ingredient being swapped: steps mentioning it count double */
  ingredientName?: string;
}

function hits(re: RegExp, text: string): number {
  return (text.match(re) ?? []).length;
}

export function inferContext(input: ContextInput): { context: Context; confidence: number; scores: Record<Context, number> } {
  const scores: Record<Context, number> = { baking: 0, cooking: 0.5, raw: 0, frying: 0 };
  const ingText = (input.ingredients ?? []).map((i) => i.name.toLowerCase()).join(' | ');
  if (LEAVENERS.test(ingText)) scores.baking += 3;
  if (/flour|maida|atta/.test(ingText) && /sugar|jaggery/.test(ingText) && /\begg|butter/.test(ingText)) scores.baking += 1.5;

  const target = (input.ingredientName ?? '').toLowerCase().trim();
  const caps = { baking: 4, frying: 3, raw: 2, cooking: 3 };
  const acc: Record<Context, number> = { baking: 0, cooking: 0, raw: 0, frying: 0 };
  for (const step of input.steps ?? []) {
    const text = (step.instruction ?? '').toLowerCase();
    const w = target && text.includes(target.split(' ').pop() ?? target) ? 2 : 1;
    acc.baking += w * hits(BAKING_RE, text);
    acc.frying += w * hits(FRYING_RE, text);
    acc.raw += w * hits(RAW_RE, text);
    acc.cooking += w * hits(COOKING_RE, text);
  }
  (Object.keys(acc) as Context[]).forEach((k) => {
    scores[k] += Math.min(caps[k], acc[k]);
  });

  switch (input.category) {
    case 'Dessert':
      scores.baking += 1;
      break;
    case 'Beverage':
      scores.raw += 2;
      break;
    case 'Breakfast':
      scores.baking += 0.5;
      break;
    case 'Dinner':
    case 'Lunch':
      scores.cooking += 1;
      break;
    case 'Snack':
      scores.frying += 0.5;
      break;
    default:
      break;
  }

  let best: Context = 'cooking';
  for (const k of ['baking', 'frying', 'raw', 'cooking'] as Context[]) {
    if (scores[k] > scores[best] + 1e-9) best = k;
  }
  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  return { context: best, confidence: Math.round((scores[best] / total) * 100) / 100, scores };
}
