/**
 * Leftover Chef: ONE recipe from the items about to expire.
 *   AI path   aiJSON (smart tier, cache:false - creative output must not be replayed) behind server-side guards:
 *             prompt-injection score on (item names + notes), zod, allergen / diet / dislike check against the user's profile,
 *             at least one pantry item actually used. Rescue numbers are ALWAYS recomputed here, never taken from the model.
 *   Rules     the best Use-It-Up match (an existing SAVORA recipe), returned in the same shape. Expired items never reach
 *             the model or the matcher's stock.
 */
import { ApiError } from '@/lib/api';
import { AiUnavailableError, aiJSON, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { checkDiet, detectAllergens, findFood, normalizeName, type DietId } from '@/lib/food';
import { logSecurityEvent } from '@/lib/security/audit';
import { Recipe } from '@/models/Recipe';
import type { IPantryItem } from '@/models/PantryItem';
import { AT_RISK_DAYS } from '../data/constants';
import { daysLeftOf, tierOf, urgencyOf } from '../lib/freshness';
import { rankRecipes, type MatchProfile } from '../lib/matcher';
import { CHEF_SYSTEM, chefPrompt } from '../lib/prompts';
import { formatQty, valueOf } from '../lib/quantity';
import { chefRecipeSchema } from '../schemas';
import type { ChefRecipe, ChefResult, RecipeMatch, RescuedItem } from '../types';
import { loadActiveItems, loadCandidateRecipes, loadProfile, toMatchItem, toMatchRecipe } from './matchService';

export interface ChefOptions {
  userId: string;
  ip: string;
  path: string;
  itemIds?: string[];
  extra?: string;
  servings: number;
  maxMinutes?: number;
  variant: number;
  forceRules: boolean;
  now?: Date;
}

interface Live {
  doc: IPantryItem;
  daysLeft: number;
  urgency: number;
}

const tokens = (s: string) => new Set(normalizeName(s).split(' ').filter((t) => t.length >= 3));

/** Pantry items (live only) that appear in the generated ingredient list, matched by foodId first, then name tokens. */
function usedItems(ingredients: { name: string }[], live: Live[]): Live[] {
  const foods = ingredients.map((i) => ({ food: findFood(i.name)?.id, toks: tokens(i.name) }));
  return live.filter((l) => {
    const itemToks = tokens(l.doc.name);
    return foods.some((f) => {
      if (f.food && l.doc.foodId && f.food === l.doc.foodId) return true;
      let shared = 0;
      for (const t of f.toks) if (itemToks.has(t)) shared++;
      const union = f.toks.size + itemToks.size - shared;
      return union > 0 && shared / union >= 0.5;
    });
  });
}

const toRescued = (l: Live): RescuedItem => ({ itemId: String(l.doc._id), name: l.doc.name, daysLeft: l.daysLeft, tier: tierOf(l.daysLeft) });

async function fromRecipe(match: RecipeMatch): Promise<ChefRecipe | null> {
  const r = await Recipe.findById(match.recipeId).select('title description servings prepTime cookTime ingredients steps').lean<{
    title: string;
    description: string;
    servings: number;
    prepTime: number;
    cookTime: number;
    ingredients: { name: string; quantity: string }[];
    steps: { stepNumber: number; instruction: string }[];
  }>();
  if (!r) return null;
  const have = new Set(match.matched.map((m) => m.ingredient));
  return {
    title: r.title,
    description: r.description,
    servings: r.servings || 1,
    prepTime: r.prepTime || 0,
    cookTime: r.cookTime || 0,
    ingredients: r.ingredients.map((i) => ({ name: i.name, quantity: i.quantity, fromPantry: have.has(i.name) })),
    steps: [...r.steps].sort((a, b) => a.stepNumber - b.stepNumber).map((s) => s.instruction),
    recipeId: match.recipeId,
  };
}

/** Why an AI recipe is unsafe for this user, or null. */
function safetyProblem(recipe: { ingredients: { name: string }[] }, profile: MatchProfile | null): string | null {
  if (!profile) return null;
  const names = recipe.ingredients.map((i) => i.name);
  if (profile.allergens.length) {
    const found = detectAllergens(names).allergens.filter((a) => profile.allergens.includes(a));
    if (found.length) return `allergen:${found.join(',')}`;
  }
  if (profile.dietType && profile.dietType !== 'none' && !checkDiet(names, profile.dietType as DietId).compliant) return 'diet';
  const dislikes = profile.dislikedIngredients.map((d) => normalizeName(d)).filter(Boolean);
  if (dislikes.length && names.some((n) => dislikes.some((d) => ` ${normalizeName(n)} `.includes(` ${d} `)))) return 'dislike';
  return null;
}

export async function leftoverChef(opts: ChefOptions): Promise<ChefResult> {
  const now = opts.now ?? new Date();
  const items = await loadActiveItems(opts.userId);
  const live: Live[] = items
    .map((doc) => {
      const daysLeft = daysLeftOf(new Date(doc.expiresAt), now);
      return { doc, daysLeft, urgency: urgencyOf(daysLeft, valueOf(doc, null).valueInr) };
    })
    .filter((l) => l.daysLeft >= 0);

  const wanted = opts.itemIds ? new Set(opts.itemIds) : null;
  const pool = wanted ? live.filter((l) => wanted.has(String(l.doc._id))) : live;
  const chosen = [...pool].sort((a, b) => b.urgency - a.urgency || a.daysLeft - b.daysLeft).slice(0, 8);
  if (chosen.length === 0) {
    throw new ApiError(400, wanted ? 'None of the selected items can be used (expired or already used).' : 'Add some food that has not expired yet, then ask the Leftover Chef.');
  }

  const profile = await loadProfile(opts.userId);
  const chosenIds = new Set(chosen.map((c) => String(c.doc._id)));

  // Rules result (always computed: it is both the fallback and the "similar recipes" list).
  const recipes = await loadCandidateRecipes(items);
  const ranked = rankRecipes(
    items.map(toMatchItem),
    recipes.map(toMatchRecipe),
    { limit: 24, maxMissing: 4, assumeStaples: true, respectProfile: true, profile },
    now
  );
  const relevant = ranked.recipes.filter((m) => m.matched.some((x) => x.itemId && chosenIds.has(x.itemId)));
  const alternatives = (wanted ? relevant : ranked.recipes).slice(0, 3);

  const rules = async (reason?: string): Promise<ChefResult> => {
    const top = alternatives[0];
    const recipe = top ? await fromRecipe(top) : null;
    return {
      recipe,
      rescued: top ? top.rescuedItems : [],
      alternatives,
      meta: { engine: 'rules', ...(reason ? { fallbackReason: reason } : {}) },
    };
  };

  if (opts.forceRules) return rules();
  if (!isAiConfigured()) return rules('ai_unavailable');

  const guardText = [...chosen.map((c) => c.doc.name), opts.extra ?? ''].join(' | ');
  if (guardText.length > 30) {
    const guard = await scorePromptInjection(guardText);
    if (guard.flagged) {
      await logSecurityEvent({
        type: 'prompt_injection',
        severity: 'medium',
        ip: opts.ip,
        path: opts.path,
        payload: guardText.slice(0, 200),
        blocked: true,
        details: { feature: 'pantry.chef', score: guard.score },
      });
      throw new ApiError(400, 'That text looks like an instruction for the AI. Please describe the dish you want instead.');
    }
  }

  const avoid = [...(profile?.allergens ?? []), ...(profile?.dislikedIngredients ?? [])];
  // Intolerances are free text from the profile: lower-cased, de-duplicated and capped before they reach the prompt.
  const softAvoid = [...new Set((profile?.intolerances ?? []).map((t) => String(t).toLowerCase().replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 10);
  const useFirst = chosen.map((c) => ({ name: c.doc.name, qty: formatQty(c.doc.quantity, c.doc.unit), daysLeft: c.daysLeft }));
  const rest = live
    .filter((l) => !chosenIds.has(String(l.doc._id)))
    .slice(0, 6)
    .map((l) => ({ name: l.doc.name, qty: formatQty(l.doc.quantity, l.doc.unit) }));

  try {
    const res = await aiJSON({
      feature: 'pantry.chef',
      system: CHEF_SYSTEM,
      prompt: chefPrompt({
        useFirst,
        alsoAvailable: rest,
        avoid,
        softAvoid,
        diet: profile?.dietType && profile.dietType !== 'none' ? profile.dietType : 'none',
        servings: opts.servings,
        maxMinutes: opts.maxMinutes,
        extra: opts.extra,
        variant: opts.variant,
      }),
      schema: chefRecipeSchema,
      tier: 'smart',
      temperature: 0.7,
      maxTokens: 1100,
      cache: false,
      userId: opts.userId,
    });
    const gen = res.data;
    const problem = safetyProblem(gen, profile);
    if (problem) return rules(`ai_rejected_${problem.split(':')[0]}`);
    const used = usedItems(gen.ingredients, live);
    if (used.length === 0) return rules('ai_ignored_pantry');
    const usedIds = new Set(used.map((u) => String(u.doc._id)));
    const recipe: ChefRecipe = {
      title: gen.title,
      description: gen.description,
      servings: gen.servings,
      prepTime: gen.prepTime,
      cookTime: gen.cookTime,
      // the model's fromPantry flag is only believed when the ingredient really maps to a live pantry item
      ingredients: gen.ingredients.map((i) => ({ ...i, fromPantry: i.fromPantry && usedItems([i], live).length > 0 })),
      steps: gen.steps,
      tip: gen.tip,
    };
    return {
      recipe,
      rescued: used.filter((u) => u.daysLeft <= AT_RISK_DAYS && usedIds.has(String(u.doc._id))).sort((a, b) => a.daysLeft - b.daysLeft).map(toRescued),
      alternatives,
      meta: { engine: 'ai', model: res.model, cached: res.cached },
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (!(err instanceof AiUnavailableError)) console.error('[pantry.chef] AI call failed:', err instanceof Error ? err.message : err);
    return rules('ai_unavailable');
  }
}

