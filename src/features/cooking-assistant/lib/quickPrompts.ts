import { GENERAL_PROMPTS, RECIPE_PROMPTS } from '../data/quickPrompts';
import type { CookRecipe } from '../types';
import { findTerms, getGlossaryEntry } from './glossaryMatcher';
import { linkIngredients } from './stepIngredients';

/** Step-aware quick prompts for cook mode / recipe chats; general ones otherwise. At most `limit` strings. */
export function buildQuickPrompts(recipe: CookRecipe | null | undefined, stepIndex = 0, limit = 4): string[] {
  if (!recipe) return GENERAL_PROMPTS.slice(0, limit);
  const out: string[] = [];
  const step = recipe.steps[stepIndex];
  if (step) {
    const term = findTerms(step.text)[0];
    const entry = term ? getGlossaryEntry(term.termId) : undefined;
    if (entry) out.push(`Explain "${entry.term.replace(/\s*\(.*\)$/, '').toLowerCase()}" for me`);
    const used = linkIngredients(recipe.ingredients, recipe.steps).byStep[stepIndex]?.[0];
    if (used !== undefined) out.push(`What can I substitute for ${recipe.ingredients[used].name.toLowerCase()}?`);
  }
  for (const p of RECIPE_PROMPTS) if (out.length < limit && !out.includes(p)) out.push(p);
  return out.slice(0, limit);
}
