/**
 * Server orchestration: loads the caller's profile, pantry, the recipe and the community votes (one query each),
 * then hands plain data to the pure engine. Server-only (reads Mongo, imports @/lib/ai for `aiAvailable`).
 *
 * Other features may import `suggestSubstitutes` instead of calling the HTTP endpoint.
 */
import { Types } from 'mongoose';
import { findFood, parseRecipeIngredient, toGrams, type AllergenId, type DietId } from '@/lib/food';
import { isAiConfigured } from '@/lib/ai';
import { PantryItem } from '@/models/PantryItem';
import { Recipe } from '@/models/Recipe';
import { SubstitutionFeedback } from '@/models/SubstitutionFeedback';
import { User } from '@/models/User';
import type {
  CommunityIndex,
  Context,
  ExcludedDTO,
  PantryIndex,
  ProfileSlice,
  ReasonId,
  RecipeRowSwaps,
  RecipeSwapsResponse,
  SubstituteMeta,
  SubstitutesResponse,
} from '../types';
import { inferContext } from './context';
import { defaultDeps, runSubstitution } from './engine';
import { foodOf, getGraph, resolveIngredient } from './graph';
import { buildConstraints, type Constraints } from './safety';
import type { TransformRecipe } from './transform';

const DAY_MS = 86_400_000;

export interface CallerData {
  profile: ProfileSlice | null;
  pantry: PantryIndex | null;
}

export async function loadProfile(userId: string | null | undefined): Promise<ProfileSlice | null> {
  if (!userId || !Types.ObjectId.isValid(userId)) return null;
  try {
    const doc = await User.findById(userId).select('profile').lean();
    const p = doc?.profile;
    if (!p) return null;
    return {
      allergens: (p.allergens ?? []) as AllergenId[],
      dietType: (p.dietType ?? 'none') as DietId | 'none',
      intolerances: p.intolerances ?? [],
      dislikedIngredients: p.dislikedIngredients ?? [],
      healthGoal: p.healthGoal ?? 'maintain',
    };
  } catch {
    return null;
  }
}

/** Active, non-expired pantry stock indexed by graph node id (grams summed when known). */
export async function loadPantry(userId: string | null | undefined, now = new Date()): Promise<PantryIndex | null> {
  if (!userId || !Types.ObjectId.isValid(userId)) return null;
  try {
    const items = await PantryItem.find({ user: userId, status: 'active' })
      .select('name foodId quantity unit expiresAt unitGrams')
      .lean<{ name: string; foodId?: string; quantity: number; unit: string; expiresAt: Date; unitGrams?: number }[]>();
    const index: PantryIndex = new Map();
    for (const it of items) {
      if (it.expiresAt && new Date(it.expiresAt).getTime() <= now.getTime()) continue;
      const node = resolveIngredient(it.name, it.foodId).nodes[0];
      if (!node) continue;
      const food = foodOf(node) ?? findFood(it.name);
      const grams =
        typeof it.unitGrams === 'number' && it.unitGrams > 0
          ? it.quantity * it.unitGrams
          : it.unit === 'pack'
            ? null
            : toGrams(it.quantity, it.unit, food);
      const days = it.expiresAt ? Math.max(0, Math.floor((new Date(it.expiresAt).getTime() - now.getTime()) / DAY_MS)) : null;
      const prev = index.get(node.id);
      if (!prev) index.set(node.id, { name: it.name, grams, expiresInDays: days });
      else {
        index.set(node.id, {
          name: prev.name,
          grams: prev.grams === null || grams === null ? (prev.grams ?? grams) : prev.grams + grams,
          expiresInDays: prev.expiresInDays === null ? days : days === null ? prev.expiresInDays : Math.min(prev.expiresInDays, days),
        });
      }
    }
    return index;
  } catch {
    return null;
  }
}

/** Community votes for the given source nodes: `${from}>${to}` -> {up, down, mine}. */
export async function loadCommunity(srcIds: string[], userId?: string | null): Promise<CommunityIndex> {
  const index: CommunityIndex = new Map();
  if (srcIds.length === 0) return index;
  try {
    const agg = await SubstitutionFeedback.aggregate<{ _id: { from: string; to: string }; up: number; down: number }>([
      { $match: { from: { $in: srcIds } } },
      {
        $group: {
          _id: { from: '$from', to: '$to' },
          up: { $sum: { $cond: [{ $gt: ['$vote', 0] }, 1, 0] } },
          down: { $sum: { $cond: [{ $lt: ['$vote', 0] }, 1, 0] } },
        },
      },
    ]);
    for (const row of agg) index.set(`${row._id.from}>${row._id.to}`, { up: row.up, down: row.down, mine: null });
    if (userId && Types.ObjectId.isValid(userId)) {
      const mine = await SubstitutionFeedback.find({ user: userId, from: { $in: srcIds } }).select('from to vote').lean();
      for (const m of mine) {
        const key = `${m.from}>${m.to}`;
        const cur = index.get(key) ?? { up: 0, down: 0, mine: null };
        index.set(key, { ...cur, mine: m.vote === 1 ? 1 : -1 });
      }
    }
  } catch {
    /* community ranking is optional */
  }
  return index;
}

export async function loadRecipe(id: string): Promise<TransformRecipe | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = await Recipe.findById(id)
    .select('title category servings ingredients steps')
    .lean<{
      _id: Types.ObjectId;
      title: string;
      category: string;
      servings: number;
      ingredients: { name: string; quantity: string; foodId?: string }[];
      steps: { stepNumber: number; instruction: string }[];
    }>();
  if (!doc) return null;
  return {
    id: String(doc._id),
    title: doc.title,
    category: doc.category,
    servings: doc.servings || 1,
    ingredients: (doc.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity, ...(i.foodId ? { foodId: i.foodId } : {}) })),
    steps: (doc.steps ?? []).map((s) => ({ stepNumber: s.stepNumber, instruction: s.instruction })),
  };
}

/** Profile (optionally) + explicit overrides -> constraints. */
export function constraintsFor(opts: {
  profile: ProfileSlice | null;
  useProfile: boolean;
  allergens?: readonly AllergenId[];
  diet?: DietId | null;
}): Constraints {
  const fromProfile =
    opts.useProfile && opts.profile
      ? {
          allergens: opts.profile.allergens,
          diets: [opts.profile.dietType] as (DietId | 'none')[],
          intolerances: opts.profile.intolerances,
          disliked: opts.profile.dislikedIngredients,
        }
      : {};
  return buildConstraints(fromProfile, { allergens: opts.allergens ?? [], diets: [opts.diet] });
}

export async function loadCaller(userId: string | null | undefined): Promise<CallerData> {
  const [profile, pantry] = await Promise.all([loadProfile(userId), loadPantry(userId)]);
  return { profile, pantry };
}

function metaFor(constraints: Constraints, foodCoverage: number, userId: string | null | undefined, started: number): SubstituteMeta {
  const g = getGraph();
  return {
    engine: 'rules',
    cached: false,
    graph: { nodes: g.nodes.size, edges: g.edgeCount },
    constraints: { allergens: [...constraints.allergens], diets: constraints.diets, intolerances: constraints.intolerances },
    foodCoverage,
    aiAvailable: Boolean(userId) && isAiConfigured(),
    ms: Date.now() - started,
  };
}

export interface SuggestInput {
  ingredient: string;
  recipeId?: string;
  context?: Context;
  reason?: ReasonId;
  limit?: number;
  qty?: string;
  hops?: 1 | 2;
  allergens?: readonly AllergenId[];
  diet?: DietId | null;
  useProfile?: boolean;
  userId?: string | null;
}

const uniqueExcluded = (list: ExcludedDTO[]): ExcludedDTO[] => {
  const seen = new Set<string>();
  return list.filter((e) => (seen.has(e.name) ? false : (seen.add(e.name), true))).slice(0, 12);
};

/** Ranked, safe substitutes for one ingredient (rules only - never calls the LLM). */
export async function suggestSubstitutes(input: SuggestInput): Promise<SubstitutesResponse> {
  const started = Date.now();
  const userId = input.userId ?? null;
  const [caller, recipe] = await Promise.all([loadCaller(userId), input.recipeId ? loadRecipe(input.recipeId) : Promise.resolve(null)]);
  const constraints = constraintsFor({ profile: caller.profile, useProfile: input.useProfile !== false, allergens: input.allergens, diet: input.diet });

  const resolution = resolveIngredient(input.ingredient);
  const node = resolution.nodes[0] ?? null;

  // locate the ingredient in the recipe: its quantity and grams make the deltas and scaled amounts real
  let qty = input.qty;
  let originalGrams: number | null = null;
  let foodId: string | undefined;
  if (recipe && node) {
    const row = recipe.ingredients.find((i) => resolveIngredient(i.name, i.foodId).nodes[0]?.id === node.id);
    if (row) {
      qty = qty ?? row.quantity;
      originalGrams = parseRecipeIngredient(row.name, row.quantity).grams;
      foodId = row.foodId;
    }
  }

  let context: Context = input.context ?? 'cooking';
  let contextSource: SubstitutesResponse['contextSource'] = input.context ? 'query' : 'default';
  if (!input.context && recipe) {
    context = inferContext({ category: recipe.category, steps: recipe.steps, ingredients: recipe.ingredients, ingredientName: input.ingredient }).context;
    contextSource = 'recipe';
  }

  const community = node ? await loadCommunity([node.id], userId) : new Map();
  const reason = input.reason ?? 'any';
  const result = runSubstitution(
    {
      text: input.ingredient,
      foodId,
      qty,
      context,
      reason,
      limit: input.limit ?? 8,
      maxHops: input.hops ?? 2,
      constraints,
      healthGoal: caller.profile?.healthGoal,
      pantry: caller.pantry,
      community,
      originalGrams,
    },
    defaultDeps()
  );

  return {
    ingredient: input.ingredient,
    resolved: result.resolved ? { id: result.resolved.id, name: result.resolved.name, group: result.resolved.group } : null,
    context,
    contextSource,
    reason,
    substitutes: result.substitutes,
    excluded: uniqueExcluded(result.excluded),
    meta: metaFor(constraints, result.foodCoverage, userId, started),
  };
}

export const MAX_BATCH_ROWS = 40;

/** Top-N swaps for every ingredient of a recipe with ONE profile / pantry / vote query (powers the row popovers). */
export async function suggestForRecipe(
  recipeId: string,
  opts: { limit?: number; useProfile?: boolean; userId?: string | null }
): Promise<RecipeSwapsResponse | null> {
  const started = Date.now();
  const userId = opts.userId ?? null;
  const [caller, recipe] = await Promise.all([loadCaller(userId), loadRecipe(recipeId)]);
  if (!recipe) return null;
  const constraints = constraintsFor({ profile: caller.profile, useProfile: opts.useProfile !== false });
  const overall = inferContext({ category: recipe.category, steps: recipe.steps, ingredients: recipe.ingredients });

  const rowsIn = recipe.ingredients.slice(0, MAX_BATCH_ROWS);
  const resolutions = rowsIn.map((ing) => resolveIngredient(ing.name, ing.foodId));
  const srcIds = [...new Set(resolutions.map((r) => r.nodes[0]?.id).filter((x): x is string => Boolean(x)))];
  const community = await loadCommunity(srcIds, userId);

  const deps = defaultDeps();
  let coverageSum = 0;
  let coverageRows = 0;
  const rows: RecipeRowSwaps[] = rowsIn.map((ing, index) => {
    const node = resolutions[index].nodes[0] ?? null;
    if (!node) return { index, name: ing.name, resolvedId: null, substitutes: [], excludedCount: 0 };
    const context = inferContext({ category: recipe.category, steps: recipe.steps, ingredients: recipe.ingredients, ingredientName: ing.name }).context;
    const result = runSubstitution(
      {
        text: ing.name,
        foodId: ing.foodId,
        qty: ing.quantity,
        context,
        reason: 'any',
        limit: opts.limit ?? 5,
        maxHops: 2,
        constraints,
        healthGoal: caller.profile?.healthGoal,
        pantry: caller.pantry,
        community,
        originalGrams: parseRecipeIngredient(ing.name, ing.quantity).grams,
      },
      deps
    );
    if (result.substitutes.length) {
      coverageSum += result.foodCoverage;
      coverageRows += 1;
    }
    return { index, name: ing.name, resolvedId: node.id, substitutes: result.substitutes, excludedCount: result.excluded.length };
  });

  return {
    recipeId: recipe.id,
    context: overall.context,
    rows,
    meta: metaFor(constraints, coverageRows ? Math.round((coverageSum / coverageRows) * 100) / 100 : 0, userId, started),
  };
}
