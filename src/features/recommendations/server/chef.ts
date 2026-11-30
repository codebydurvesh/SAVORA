/**
 * AI Chef orchestration: generate -> validate (untrusted output) -> at most one semantic retry -> enrich -> save.
 * Time budget (route limit 60 s): a semantic retry only starts if < 20 s have elapsed, the whole pipeline races a 48 s
 * deadline, and every failure path ends in a deterministic fallback (existing recipes ranked by ingredient coverage).
 */
import { AiUnavailableError, aiJSON } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { enrichRecipe } from '@/lib/food';
import { Recipe } from '@/models/Recipe';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import { constraintsFromProfile, checkIngredientNames } from '../lib/constraints';
import {
  dietTypeFromTags,
  pickChefImage,
  suggestByIngredients,
  validateChefRecipe,
  withDeadline,
  type ChefContext,
} from '../lib/chefRules';
import { urgencyOf } from '../lib/pantryMatch';
import { CHEF_SYSTEM, chefPrompt } from '../lib/prompts';
import { toCardDTO } from '../lib/recommender';
import { sanitizeText, slug } from '../lib/text';
import { generatedRecipeSchema, type ChefRequest, type GeneratedRecipe } from '../schemas';
import type { ChefResponse, SavedRecipeDTO } from '../types';
import { dedupeKeyFor } from './interactions';
import { getModel, invalidateModel, loadUserSignals, toLite, type LeanRecipe } from './loader';

export const CHEF_DAILY_CAP = 10;
const DEADLINE_MS = 48_000;
const RETRY_BEFORE_MS = 20_000;
const ENERGY_DIETS = ['keto', 'low_carb', 'high_protein'];

export interface ChefResult {
  status: 201 | 200;
  data: ChefResponse;
}

async function uniqueTitle(userId: string, title: string): Promise<string> {
  const base = title.slice(0, 90);
  if (!(await Recipe.exists({ author: userId, title: base }))) return base;
  const tagged = `${base} (AI)`;
  if (!(await Recipe.exists({ author: userId, title: tagged }))) return tagged;
  return `${base} (AI ${Date.now().toString(36).slice(-4)})`;
}

async function saveRecipe(userId: string, gen: GeneratedRecipe, servings: number): Promise<SavedRecipeDTO> {
  const enriched = enrichRecipe({ ingredients: gen.ingredients, servings: gen.servings || servings });
  const title = await uniqueTitle(userId, gen.title);
  const doc = await Recipe.create({
    title,
    description: gen.description,
    image: { url: pickChefImage(title, gen.category, gen.ingredients.map((i) => i.name)) },
    ingredients: enriched.ingredients,
    steps: gen.steps.map((s, i) => ({ stepNumber: i + 1, instruction: s.instruction })),
    prepTime: gen.prepTime,
    cookTime: gen.cookTime,
    servings: gen.servings,
    difficulty: gen.difficulty,
    category: gen.category,
    dietType: dietTypeFromTags(enriched.dietTags),
    author: userId,
    cuisine: gen.cuisine || undefined,
    tags: [...new Set(['ai-generated', ...(gen.cuisine ? [slug(gen.cuisine)] : []), ...gen.tags.map((t) => slug(t))])].slice(0, 10),
    source: 'ai',
    nutrition: enriched.nutrition,
    allergens: enriched.allergens,
    dietTags: enriched.dietTags,
    estimatedCost: enriched.estimatedCost,
  });
  // creating a dish is a positive taste signal for its author (best effort)
  try {
    await RecipeInteraction.create({ user: userId, recipe: doc._id, type: 'like', source: 'chef', dedupeKey: dedupeKeyFor('like', Date.now()) });
  } catch {
    /* duplicate / transient: ignore */
  }
  invalidateModel();
  const card = toCardDTO(toLite(doc.toObject() as unknown as LeanRecipe));
  return {
    ...card,
    ingredients: doc.ingredients.map((i) => ({ name: i.name, quantity: i.quantity, foodId: i.foodId })),
    steps: doc.steps.map((s) => ({ stepNumber: s.stepNumber, instruction: s.instruction })),
    tip: gen.tip,
  };
}

export async function runChef(input: ChefRequest, userId: string): Promise<ChefResult> {
  const t0 = Date.now();
  const since = new Date(t0 - 24 * 3_600_000);
  const made = await Recipe.countDocuments({ author: userId, source: 'ai', createdAt: { $gte: since } });
  if (made >= CHEF_DAILY_CAP) {
    throw new ApiError(429, `Daily AI Chef limit reached (${CHEF_DAILY_CAP} recipes per 24 hours). Try again tomorrow.`);
  }

  const signals = await loadUserSignals(userId, t0);
  const cons = constraintsFromProfile(signals.profile);
  const mustUse = [...new Set(input.ingredients.map((i) => sanitizeText(i, 40)).filter((i) => i.length >= 2))];

  // reject impossible requests before spending any AI quota
  const effectiveDiet = input.diet ?? cons.diet;
  const quick = checkIngredientNames(
    mustUse,
    { ...cons, diet: ENERGY_DIETS.includes(effectiveDiet) || effectiveDiet === 'none' ? 'none' : (effectiveDiet as typeof cons.diet) },
    input.servings
  );
  if (!quick.ok) {
    throw new ApiError(422, `"${quick.detail}" conflicts with your ${quick.reason} restriction. Remove it from the list and try again.`);
  }

  const mayUse = input.usePantry
    ? signals.pantry
        .filter((p) => (p.expiresAt === null || p.expiresAt > t0) && !mustUse.some((m) => m.toLowerCase() === p.name.toLowerCase()))
        .filter((p) => checkIngredientNames([p.name], { ...cons, diet: 'none' }).ok)
        .sort((a, b) => urgencyOf(b.expiresAt, t0) - urgencyOf(a.expiresAt, t0))
        .slice(0, 12)
        .map((p) => ({ name: p.name, expiringSoon: urgencyOf(p.expiresAt, t0) >= 1 }))
    : [];

  const ctx: ChefContext = {
    mustUse,
    maxMinutes: input.maxMinutes,
    cons,
    extraDiet: input.diet && input.diet !== cons.diet ? input.diet : undefined,
    servings: input.servings,
  };

  const fallback = async (reason: 'ai_unavailable' | 'timeout'): Promise<ChefResult> => {
    const model = await getModel();
    const names = [...mustUse, ...mayUse.map((m) => m.name)];
    return {
      status: 200,
      data: {
        recipe: null,
        suggestions: suggestByIngredients(model, signals, names, 6, Date.now()),
        warnings: [],
        meta: { engine: 'rules', attempts: 0, reason },
      },
    };
  };

  let issues: string[] = [];
  let attempts = 0;
  let lastModel = '';
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const elapsed = Date.now() - t0;
      if (attempt === 2 && elapsed > RETRY_BEFORE_MS) break;
      attempts = attempt;
      const res = await withDeadline(
        aiJSON({
          feature: 'recommendations.chef',
          system: CHEF_SYSTEM,
          prompt: chefPrompt({
            mustUse,
            mayUse,
            maxMinutes: input.maxMinutes,
            cuisine: input.cuisine,
            category: input.category,
            diet: effectiveDiet,
            bannedAllergens: cons.allergens,
            bannedWords: cons.disliked,
            softAvoid: cons.intolerances,
            servings: input.servings,
            difficulty: input.difficulty,
            notes: input.notes,
            issues,
          }),
          schema: generatedRecipeSchema,
          tier: 'smart',
          temperature: 0.8,
          maxTokens: 1800,
          cache: false,
          userId,
        }),
        DEADLINE_MS - elapsed
      );
      lastModel = res.model;
      const v = validateChefRecipe(res.data, ctx);
      const problems = [...v.hard, ...v.soft];
      const lastChance = attempt === 2 || Date.now() - t0 > RETRY_BEFORE_MS;
      if (problems.length === 0 || (lastChance && v.hard.length === 0)) {
        const recipe = await saveRecipe(userId, v.recipe, input.servings);
        return {
          status: 201,
          data: {
            recipe,
            warnings: v.soft.map((s) => `Chef's note: ${s}.`),
            meta: { engine: 'ai', model: lastModel, attempts },
          },
        };
      }
      if (lastChance) break; // unsafe and no time / attempts left
      issues = problems;
    }
  } catch (err) {
    if (err instanceof AiUnavailableError) return fallback('ai_unavailable');
    if (err instanceof Error && err.message === 'timeout') return fallback('timeout');
    throw err;
  }
  throw new ApiError(
    422,
    'The chef could not create a recipe that fits your dietary profile with those ingredients. Try different ingredients or a longer time limit.'
  );
}
