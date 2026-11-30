/**
 * Deterministic "Smart rules" answers: the fallback when the AI is unavailable AND the instant path for voice questions that
 * the recipe itself can answer ("how much salt?", "what's next?"). Pure TypeScript: runs in the browser and on the server.
 *
 * Intent classification is an ordered regex cascade (first match wins); each handler answers from structured data:
 *   allergen -> recipe.allergens vs the user's profile       amount   -> scaled ingredient line + the step that uses it
 *   time     -> timers found in the current step             step     -> current / next instruction
 *   substitution -> data/substitutions (filtered by allergens + diet)
 *   storage  -> food catalogue storage tip + shelf life      doneness / technique / default -> BM25 retrieval (lib/knowledge)
 */
import { SUBSTITUTIONS, type SubEntry } from '../data/substitutions';
import { findFood, getShelfLifeDays, normalizeName } from '@/lib/food';
import type { AssistantProfile, CookRecipe, RuleAnswer } from '../types';
import { findTerms, getGlossaryEntry } from './glossaryMatcher';
import { getBaseIndex, MIN_ANSWER_SCORE, search } from './knowledge';
import { scaleQuantityText } from './quantity';
import { findIngredientIndex, linkIngredients } from './stepIngredients';
import { extractTimers, formatDuration } from './timerExtractor';

export interface RulesContext {
  recipe?: CookRecipe | null;
  stepIndex?: number;
  /** servings scale factor (1 = as written) */
  factor?: number;
  profile?: AssistantProfile | null;
}

export type RuleIntent = 'allergen' | 'amount' | 'time' | 'step' | 'substitution' | 'storage' | 'doneness' | 'technique' | 'general' | 'help';

const RE = {
  storage: /\b(leftover|store|storage|keep|fridge|refrigerat|freezer|freeze|shelf life|go bad|spoil|last for|how long (does|do|will|can).*(last|keep|stay))/i,
  allergen: /\b(allerg|safe for me|safe to eat|can i eat|can i have|vegan\b|vegetarian|gluten|dairy|lactose|nut free|peanut|contains? (milk|egg|nut|soy|wheat))/i,
  amount: /\bhow (much|many)\b/i,
  time: /\bhow (long|many minutes|many hours)\b|\bhow much time\b/i,
  step: /\b(what('?s| is| do i do)?|which)\s+(the\s+)?(next|current|this|now)\b|\bnext step\b|\bcurrent step\b|\bwhat now\b|\bread (me )?(the )?step\b/i,
  substitution: /\b(substitut|replace|replacement|instead of|swap|alternative|out of|ran out|run out|don'?t have|do not have|without|can i use|what (else )?can i use)/i,
  doneness: /\b(done|ready|cooked through|doneness|golden|temperature|temp\b|internal|how do i know|how can i tell|undercooked|raw|pink|overcooked)/i,
  technique: /\b(what (is|does|are)|meaning of|mean\b|explain|define|how (do|to|can) (i|you)? ?)/i,
};

const SUB_EXTRACT: RegExp[] = [
  /(?:substitutes?|substitution|replacements?|alternatives?|swaps?)\s+(?:for|of)\s+(.+)/i,
  /instead of\s+(.+)/i,
  /(?:replace|swap out|swap)\s+(?:the\s+)?(.+?)(?:\s+with\b.*)?$/i,
  /(?:out of|ran out of|run out of|don'?t have|do not have|without|no)\s+(.+)/i,
  /can i use .+? (?:for|in place of)\s+(.+)/i,
];

function cleanTarget(raw: string): string {
  return raw
    .replace(/[?.!]+$/g, '')
    .replace(/\b(in|for|on) (this|the|my) (recipe|dish|step)\b.*$/i, '')
    .replace(/\b(here|today|right now|at home)\b.*$/i, '')
    .replace(/^(the|some|any|a|an|my)\s+/i, '')
    .trim();
}

function fmtList(items: string[]): string {
  return items.map((i) => `- ${i}`).join('\n');
}

function profileBlockers(profile?: AssistantProfile | null) {
  const allergens = new Set((profile?.allergens ?? []).map((a) => a.toLowerCase()));
  if ((profile?.intolerances ?? []).some((i) => /lactose|dairy/i.test(i))) allergens.add('milk');
  const diet = profile?.dietType ?? 'none';
  return { allergens, vegan: diet === 'vegan', vegetarian: ['vegetarian', 'eggetarian', 'jain', 'vegan'].includes(diet) };
}

function findSubEntry(target: string): SubEntry | null {
  const t = normalizeName(target);
  if (!t) return null;
  const norm = (s: string) => normalizeName(s);
  const exact = SUBSTITUTIONS.find((e) => norm(e.ingredient) === t || e.aliases.some((a) => norm(a) === t));
  if (exact) return exact;
  const food = findFood(target)?.id;
  if (food) {
    const byFood = SUBSTITUTIONS.find((e) => findFood(e.ingredient)?.id === food || e.aliases.some((a) => findFood(a)?.id === food));
    if (byFood) return byFood;
  }
  return (
    SUBSTITUTIONS.find((e) => t.includes(norm(e.ingredient)) || [e.ingredient, ...e.aliases].some((a) => norm(a).split(' ').every((w) => t.split(' ').includes(w)))) ?? null
  );
}

function answerSubstitution(target: string, ctx: RulesContext): RuleAnswer {
  const href = `/substitutions?ingredient=${encodeURIComponent(target)}${ctx.recipe ? `&recipeId=${ctx.recipe.id}` : ''}`;
  const links = [{ label: 'Open the full substitution guide', href }];
  const entry = findSubEntry(target);
  if (!entry) {
    return {
      intent: 'substitution',
      confidence: 0.3,
      text: `I don't have a quick swap for **${target}** in my offline notes. Try the full substitution guide, which scores alternatives for your recipe and diet.`,
      links,
    };
  }
  const block = profileBlockers(ctx.profile);
  const allowed = entry.options.filter(
    (o) => !o.allergens.some((a) => block.allergens.has(a)) && (!block.vegan || o.vegan) && (!block.vegetarian || o.vegetarian)
  );
  const skipped = entry.options.length - allowed.length;
  const top = allowed.slice(0, 3);
  if (top.length === 0) {
    return { intent: 'substitution', confidence: 0.5, text: `Every quick swap I know for **${entry.ingredient}** clashes with your allergies or diet. Check the full guide for safe options.`, links };
  }
  const lines = top.map((o) => `**${o.name}**: ${o.ratio}${o.notes ? ` (${o.notes})` : ''}`);
  return {
    intent: 'substitution',
    confidence: 0.85,
    text: `Instead of **${entry.ingredient}**, you can use:\n${fmtList(lines)}${skipped ? `\n\nI skipped ${skipped} option${skipped > 1 ? 's' : ''} that clash with your allergies or diet.` : ''}`,
    links,
  };
}

function answerAmount(question: string, ctx: RulesContext): RuleAnswer {
  const r = ctx.recipe;
  if (!r) return { intent: 'amount', confidence: 0.3, text: 'Open a recipe (or cook mode) and I can look up exact amounts for you.' };
  const factor = ctx.factor ?? 1;
  const target = cleanTarget(question.replace(/^.*?\bhow (much|many)\b/i, '').replace(/\b(do i|should i|are|is|does|to)\b/gi, ' ').replace(/\b(need|add|use|put|of|in|the|this|recipe|required)\b/gi, ' '));
  const idx = target ? findIngredientIndex(target, r.ingredients) : null;
  const servings = Math.round(r.servings * factor * 10) / 10;
  if (idx === null) {
    const lines = r.ingredients.slice(0, 12).map((i) => `${scaleQuantityText(i.quantity, factor).text} ${i.name}`);
    return { intent: 'amount', confidence: 0.4, text: `I couldn't match that to an ingredient. For ${servings} servings of **${r.title}** you need:\n${fmtList(lines)}` };
  }
  const ing = r.ingredients[idx];
  const scaled = scaleQuantityText(ing.quantity, factor).text;
  const used = linkIngredients(r.ingredients, r.steps).firstUse[idx];
  return {
    intent: 'amount',
    confidence: 0.95,
    text: `For ${servings} serving${servings === 1 ? '' : 's'} you need **${scaled}** ${ing.name}${used !== null ? ` (first used in step ${used + 1})` : ''}.`,
  };
}

function answerTime(ctx: RulesContext): RuleAnswer {
  const r = ctx.recipe;
  if (!r) return { intent: 'time', confidence: 0.3, text: 'Open a recipe and I can tell you the timings step by step.' };
  const step = r.steps[ctx.stepIndex ?? 0];
  const timers = step ? extractTimers(step.text) : [];
  if (timers.length) {
    const list = timers.map((t) => `${t.label}: ${formatDuration(t.lowSec)}${t.highSec > t.lowSec ? ` to ${formatDuration(t.highSec)}` : ''}`);
    return { intent: 'time', confidence: 0.9, text: `This step (${(ctx.stepIndex ?? 0) + 1}) has:\n${fmtList(list)}` };
  }
  return { intent: 'time', confidence: 0.7, text: `This step has no set time. The whole recipe takes about **${r.prepTime + r.cookTime} minutes** (${r.prepTime} prep, ${r.cookTime} cooking).` };
}

function answerStep(question: string, ctx: RulesContext): RuleAnswer {
  const r = ctx.recipe;
  if (!r || r.steps.length === 0) return { intent: 'step', confidence: 0.3, text: 'Open a recipe in cook mode and I can walk you through it.' };
  const cur = Math.min(ctx.stepIndex ?? 0, r.steps.length - 1);
  const wantsNext = /\bnext\b/i.test(question);
  const idx = wantsNext ? cur + 1 : cur;
  if (idx >= r.steps.length) return { intent: 'step', confidence: 0.9, text: "That was the last step. Time to serve and enjoy!" };
  return { intent: 'step', confidence: 0.95, text: `${wantsNext ? 'Next, ' : ''}step ${idx + 1} of ${r.steps.length}: ${r.steps[idx].text}` };
}

function answerAllergen(question: string, ctx: RulesContext): RuleAnswer {
  const r = ctx.recipe;
  if (!r) return { intent: 'allergen', confidence: 0.3, text: 'Open a recipe and I can check it against your allergies and diet.' };
  const mine = (ctx.profile?.allergens ?? []).map((a) => a.toLowerCase());
  const conflicts = r.allergens.filter((a) => mine.includes(a.toLowerCase()));
  const lines: string[] = [];
  lines.push(r.allergens.length ? `**${r.title}** contains: ${r.allergens.join(', ')}.` : `No common allergens are tagged for **${r.title}**.`);
  if (conflicts.length) lines.push(`Warning: it matches your allergy profile (${conflicts.join(', ')}). Do not cook it as written, ask for a substitute.`);
  else if (mine.length) lines.push(`None of your listed allergens (${mine.join(', ')}) are tagged in this recipe.`);
  const diet = ctx.profile?.dietType;
  if (diet && diet !== 'none') lines.push(r.dietTags.includes(diet) ? `It is tagged ${diet.replace('_', ' ')}.` : `It is not tagged ${diet.replace('_', ' ')}, so check the ingredients.`);
  lines.push('Always read packaged ingredient labels too.');
  void question;
  return { intent: 'allergen', confidence: 0.9, text: lines.join('\n') };
}

const STORAGE_NOISE = /\b(how|long|does|do|will|can|last|keep|store|stored|stay|good|in|the|fridge|refrigerator|freezer|freeze|leftovers?|cooked|for|is|are|it|my|safe|to|eat|go|bad|spoil|shelf|life)\b/gi;

function answerStorage(question: string): RuleAnswer {
  const subject = question.replace(STORAGE_NOISE, ' ').replace(/[?.!,]/g, ' ').replace(/\s+/g, ' ').trim();
  const food = subject ? findFood(subject) : null;
  if (food) {
    const fridge = getShelfLifeDays(food, 'fridge');
    const freezer = getShelfLifeDays(food, 'freezer');
    const times = [fridge ? `about ${fridge} days in the fridge` : '', freezer ? `up to ${freezer} days frozen` : ''].filter(Boolean).join(', ');
    return { intent: 'storage', confidence: 0.85, text: `**${food.name}**: ${food.storageTip}${times ? ` Typical shelf life: ${times}.` : ''}` };
  }
  const hit = search(getBaseIndex(), 'leftovers reheating store safe', 1, ['doneness'])[0];
  return { intent: 'storage', confidence: 0.6, text: hit ? `**${hit.doc.title}**: ${hit.doc.text}` : 'Refrigerate cooked food within 2 hours and eat it within 3-4 days.' };
}

function answerRetrieval(question: string, ctx: RulesContext, kinds?: ('glossary' | 'doneness' | 'substitution')[]): RuleAnswer | null {
  const r = ctx.recipe;
  const stepText = r?.steps[ctx.stepIndex ?? 0]?.text ?? '';
  const q = kinds?.includes('doneness') ? `${question} ${r?.title ?? ''} ${stepText}` : question;
  const hit = search(getBaseIndex(), q, 1, kinds)[0];
  if (!hit || hit.score < MIN_ANSWER_SCORE) return null;
  if (hit.doc.kind === 'substitution') {
    const entry = SUBSTITUTIONS.find((e) => `substitution:${e.id}` === hit.doc.id);
    if (entry) return answerSubstitution(entry.ingredient, ctx);
  }
  return { intent: hit.doc.kind === 'glossary' ? 'technique' : 'doneness', confidence: Math.min(0.9, 0.4 + hit.score / 20), text: `**${hit.doc.title}**: ${hit.doc.text}` };
}

export const HELP_TEXT =
  'I can answer from this recipe and my cooking notes: ingredient amounts, timings, substitutions, doneness and temperatures, techniques and storage. Try one of the suggestions below.';

export function classify(question: string): RuleIntent {
  const q = question.trim();
  if (RE.storage.test(q)) return 'storage';
  if (RE.allergen.test(q) && !RE.substitution.test(q)) return 'allergen';
  if (RE.amount.test(q)) return 'amount';
  if (RE.time.test(q)) return 'time';
  if (RE.step.test(q)) return 'step';
  if (RE.substitution.test(q)) return 'substitution';
  if (findTerms(q).length && RE.technique.test(q)) return 'technique';
  if (RE.doneness.test(q)) return 'doneness';
  if (RE.technique.test(q)) return 'technique';
  return 'general';
}

/** Answer a cooking question without any AI. Never throws; always returns text. */
export function answerWithRules(question: string, ctx: RulesContext = {}): RuleAnswer {
  const q = (question ?? '').trim().slice(0, 600);
  if (!q) return { intent: 'help', confidence: 0, text: HELP_TEXT };
  const intent = classify(q);

  switch (intent) {
    case 'storage':
      return answerStorage(q);
    case 'allergen':
      return answerAllergen(q, ctx);
    case 'amount':
      return answerAmount(q, ctx);
    case 'time':
      return answerTime(ctx);
    case 'step':
      return answerStep(q, ctx);
    case 'substitution': {
      for (const re of SUB_EXTRACT) {
        const m = q.match(re);
        const target = m ? cleanTarget(m[1]) : '';
        if (target) return answerSubstitution(target, ctx);
      }
      return answerRetrieval(q, ctx, ['substitution']) ?? { intent: 'substitution', confidence: 0.3, text: 'Which ingredient do you want to replace? For example: "What can I use instead of buttermilk?"' };
    }
    case 'technique': {
      const hit = findTerms(q)[0];
      if (hit) {
        const g = getGlossaryEntry(hit.termId);
        if (g) return { intent: 'technique', confidence: 0.95, text: `**${g.term}**: ${g.definition}` };
      }
      return answerRetrieval(q, ctx, ['glossary']) ?? answerRetrieval(q, ctx) ?? { intent: 'help', confidence: 0.1, text: HELP_TEXT };
    }
    case 'doneness':
      return answerRetrieval(q, ctx, ['doneness']) ?? answerRetrieval(q, ctx) ?? { intent: 'help', confidence: 0.1, text: HELP_TEXT };
    default:
      return answerRetrieval(q, ctx) ?? { intent: 'help', confidence: 0.1, text: HELP_TEXT };
  }
}

/** True when the rules can answer this exactly from recipe data (used by voice to skip the network). */
export function isLocalFastPath(question: string): boolean {
  const intent = classify(question);
  return intent === 'amount' || intent === 'step' || intent === 'time';
}

