/**
 * AI Chef: deterministic validation of generated recipes + image choice + the no-AI fallback (pure).
 * An LLM answer is treated as UNTRUSTED input: sanitised, checked against the user's constraints, the requested
 * ingredients and the time budget before anything is saved.
 */
import { normalizeName } from '@/lib/food';
import type { DietId } from '@/lib/food/types';
import { CATEGORY_POOLS, CHEF_IMAGES, DISH_RULES, FALLBACK_CHEF_IMAGE, SPECIFIC_RULES } from '../data/chefImages';
import type { GeneratedRecipe } from '../schemas';
import type { RecItem } from '../types';
import { checkIngredientNames, type Constraints } from './constraints';
import { mmr } from './fusion';
import { buildPantryIndex } from './pantryMatch';
import {
  byScore,
  eligible,
  poolOf,
  prepareUser,
  renderItem,
  scorePool,
  simBetween,
  type RecModel,
  type UserSignals,
} from './recommender';
import { hashString, ingredientKey, ingredientTokens, sanitizeText } from './text';

export interface ChefContext {
  mustUse: string[];
  maxMinutes: number;
  cons: Constraints;
  /** diet requested in the form when it differs from the profile diet */
  extraDiet?: DietId | 'none';
  servings: number;
}

export interface ChefValidation {
  recipe: GeneratedRecipe;
  /** safety failures: the recipe must NOT be saved */
  hard: string[];
  /** quality failures: retry once, then save with a warning */
  soft: string[];
  coverage: number;
}

/** Fraction of the requested ingredients that appear (same catalogue food, or a shared ingredient word). */
export function ingredientCoverage(mustUse: string[], generated: string[]): { ratio: number; missing: string[] } {
  if (mustUse.length === 0) return { ratio: 1, missing: [] };
  const genKeys = new Set(generated.map((g) => ingredientKey(g)));
  const genTokens = new Set(generated.flatMap((g) => ingredientTokens(g)));
  const missing: string[] = [];
  for (const m of mustUse) {
    const key = ingredientKey(m);
    const hit = (key.startsWith('food:') && genKeys.has(key)) || ingredientTokens(m).some((t) => genTokens.has(t));
    if (!hit) missing.push(m);
  }
  return { ratio: (mustUse.length - missing.length) / mustUse.length, missing };
}

/** Sanitises the generated text and runs the safety / coverage / time checks. Never throws. */
export function validateChefRecipe(raw: GeneratedRecipe, ctx: ChefContext): ChefValidation {
  const seen = new Set<string>();
  const ingredients = raw.ingredients
    .map((i) => ({ name: sanitizeText(i.name, 60), quantity: sanitizeText(i.quantity, 40) }))
    .filter((i) => i.name.length >= 2 && i.quantity && !seen.has(i.name.toLowerCase()) && !!seen.add(i.name.toLowerCase()));
  const recipe: GeneratedRecipe = {
    ...raw,
    title: sanitizeText(raw.title, 100),
    description: sanitizeText(raw.description, 500),
    cuisine: raw.cuisine ? sanitizeText(raw.cuisine, 40) : undefined,
    tags: raw.tags.map((t) => sanitizeText(t, 24).toLowerCase()).filter((t) => t.length >= 2),
    ingredients,
    steps: raw.steps.map((s) => ({ instruction: sanitizeText(s.instruction, 400) })).filter((s) => s.instruction.length >= 5),
    tip: raw.tip ? sanitizeText(raw.tip, 240) : undefined,
  };

  const hard: string[] = [];
  const soft: string[] = [];
  const names = recipe.ingredients.map((i) => i.name);
  if (recipe.title.length < 3 || recipe.description.length < 10) hard.push('the title or description was empty after cleaning');
  if (recipe.ingredients.length < 3) hard.push('fewer than 3 usable ingredients');
  if (recipe.steps.length < 3) hard.push('fewer than 3 usable steps');

  const safety = checkIngredientNames(names, ctx.cons, ctx.servings);
  if (!safety.ok) hard.push(`it contains "${safety.detail}", which conflicts with the cook's ${safety.reason} restriction - remove or replace it`);
  if (ctx.extraDiet && ctx.extraDiet !== 'none' && ctx.extraDiet !== ctx.cons.diet) {
    const extra = checkIngredientNames(names, { ...ctx.cons, diet: ctx.extraDiet, allergens: [], disliked: [] }, ctx.servings);
    if (!extra.ok) hard.push(`it is not ${ctx.extraDiet.replace('_', '-')} ("${extra.detail}")`);
  }

  const cov = ingredientCoverage(ctx.mustUse, names);
  if (cov.ratio < Math.ceil(0.75 * ctx.mustUse.length) / Math.max(1, ctx.mustUse.length)) {
    soft.push(`it does not use these requested ingredients: ${cov.missing.join(', ')}`);
  }
  if (recipe.prepTime + recipe.cookTime > Math.ceil(1.2 * ctx.maxMinutes)) {
    soft.push(`it takes ${recipe.prepTime + recipe.cookTime} minutes but the limit is ${ctx.maxMinutes}`);
  }
  return { recipe, hard, soft, coverage: cov.ratio };
}

/** Dish keyword -> a seed image (deterministic per title); falls back to a category pool, then to the generic image. */
export function pickChefImage(title: string, category: string, ingredientNames: string[] = []): string {
  const hay = normalizeName(`${title} ${ingredientNames.join(' ')}`);
  const titleOnly = normalizeName(title);
  const rule =
    SPECIFIC_RULES.find((r) => r.re.test(titleOnly)) ??
    DISH_RULES.find((r) => r.re.test(titleOnly)) ??
    DISH_RULES.find((r) => r.re.test(hay));
  const pool = rule?.pool ?? CATEGORY_POOLS[category];
  if (!pool?.length) return FALLBACK_CHEF_IMAGE;
  return CHEF_IMAGES[pool[hashString(title) % pool.length]];
}

/** Maps enrichRecipe's diet tags onto the legacy five-value `Recipe.dietType`. The model never chooses it. */
export function dietTypeFromTags(tags: string[]): 'Vegan' | 'Keto' | 'Balanced' {
  return tags.includes('vegan') ? 'Vegan' : tags.includes('keto') ? 'Keto' : 'Balanced';
}

/** Deadline race: resolves with the promise result, or rejects with `Error('timeout')`. */
export function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), Math.max(1, ms));
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/** The no-AI fallback: existing recipes ranked by how much of the typed ingredient list they use (pantry matcher). */
export function suggestByIngredients(model: RecModel, user: UserSignals, names: string[], limit: number, now: number): RecItem[] {
  const synthetic = buildPantryIndex(names.map((name) => ({ name, expiresAt: null })), now);
  const ctx = { ...prepareUser(model, user, now), pantry: synthetic };
  const { list } = eligible(model, ctx, {});
  const pool = poolOf(list, ctx);
  const cookable = pool.filter((p) => (p.pm?.coverage ?? 0) > 0);
  const sp = scorePool(model, ctx, cookable.length ? cookable : pool, 'pantry');
  sp.scored.sort(byScore);
  const picked = mmr(sp.scored.slice(0, limit * 3), limit, 0.85, simBetween(model));
  return picked.map((s) => renderItem(model, ctx, s, sp, now));
}
