/**
 * Server helpers for the transformer endpoints: build a plan from a request body, and save a plan as a new Recipe
 * variant (idempotent, never touches the parent recipe or its Cloudinary asset).
 */
import { createHash } from 'node:crypto';
import type { Types } from 'mongoose';
import { ApiError } from '@/lib/api';
import { enrichRecipe } from '@/lib/food';
import { Recipe } from '@/models/Recipe';
import { GOALS } from '../data/goals';
import type { GoalId } from '../types';
import { loadCaller, loadCommunity, constraintsFor, loadRecipe } from './service';
import { resolveIngredient } from './graph';
import { planTransform, TransformError, type TransformPlan, type TransformRecipe } from './transform';

export interface TransformRequest {
  recipeId: string;
  goals: GoalId[];
  picks: { index: number; substituteId: string }[];
  calorieTargetPct?: number;
  useProfile: boolean;
}

/** Load everything the planner needs (one query each) and run it. Throws ApiError(404 / 400). */
export async function planForRequest(body: TransformRequest, userId: string | null): Promise<{ plan: TransformPlan; recipe: TransformRecipe }> {
  const recipe = await loadRecipe(body.recipeId);
  if (!recipe) throw new ApiError(404, 'Recipe not found');
  const caller = await loadCaller(userId);
  const constraints = constraintsFor({ profile: caller.profile, useProfile: body.useProfile });
  const srcIds = [...new Set(recipe.ingredients.map((i) => resolveIngredient(i.name, i.foodId).nodes[0]?.id).filter((x): x is string => Boolean(x)))];
  const community = await loadCommunity(srcIds, userId);
  try {
    const plan = planTransform({
      recipe,
      goals: body.goals,
      picks: body.picks,
      calorieTargetPct: body.calorieTargetPct,
      constraints,
      healthGoal: caller.profile?.healthGoal,
      pantry: caller.pantry,
      community,
    });
    return { plan, recipe };
  } catch (err) {
    if (err instanceof TransformError) throw new ApiError(err.status, err.message);
    throw err;
  }
}

/** Stable key: same parent + goals + swaps -> same key, so a double click returns the existing variant. */
export function variantKey(recipeId: string, goals: GoalId[], swaps: { index: number; substituteId: string }[]): string {
  const material = [recipeId, [...goals].sort().join(','), swaps.map((s) => `${s.index}:${s.substituteId}`).sort().join(',')].join('|');
  return createHash('sha1').update(material).digest('hex').slice(0, 12);
}

const SYSTEM_TAG = /^(vk:|based-on:|variant$|.+-variant$|planner-pool$|ai-generated$)/;

export function variantTitle(base: string, label: string): string {
  const suffix = ` (${label})`;
  const room = Math.max(10, 100 - suffix.length);
  const head = base.length > room ? `${base.slice(0, room - 1).trim()}…` : base;
  return `${head}${suffix}`.slice(0, 100);
}

export interface SavedVariant {
  created: boolean;
  recipe: { _id: string; title: string };
}

export async function saveVariant(body: TransformRequest & { rewriteSteps: boolean }, userId: string): Promise<SavedVariant> {
  const { plan, recipe } = await planForRequest(body, userId);
  const dto = plan.dto;
  if (dto.unresolved.length > 0) {
    throw new ApiError(409, `This recipe cannot be fully converted yet (${dto.unresolved.length} ingredient(s) need a manual change)`, {
      unresolved: dto.unresolved.map((u) => `${u.name}: ${u.reason}`),
    });
  }
  if (dto.swaps.length === 0) throw new ApiError(400, 'Nothing to save: no swaps were found for these choices');

  const swapKeys = dto.swaps.map((s) => ({ index: s.index, substituteId: s.substitute.id }));
  const key = variantKey(recipe.id, dto.goals, swapKeys);
  const tag = `vk:${key}`;
  const existing = await Recipe.findOne({ author: userId, tags: tag }).select('title').lean<{ _id: Types.ObjectId; title: string }>();
  if (existing) return { created: false, recipe: { _id: String(existing._id), title: existing.title } };

  const parent = await Recipe.findById(recipe.id).lean();
  if (!parent) throw new ApiError(404, 'Recipe not found');

  const label = dto.goals.length ? dto.goals.map((g) => GOALS[g].label).join(', ') : 'Custom swaps';
  const enrichment = enrichRecipe({ ingredients: dto.newIngredients, servings: recipe.servings });
  const steps = body.rewriteSteps ? plan.newSteps : recipe.steps.map((s, i) => ({ stepNumber: i + 1, instruction: s.instruction }));
  const parentTags = (parent.tags ?? []).filter((t) => !SYSTEM_TAG.test(t));
  const description = `Variant of "${parent.title}" (${label}). ${parent.description}`.slice(0, 500);

  const created = await Recipe.create({
    title: variantTitle(parent.title, label),
    description,
    // the parent's image URL only: never copy publicId, so deleting the variant cannot delete the parent's upload
    image: { url: parent.image.url },
    ingredients: enrichment.ingredients,
    steps,
    prepTime: parent.prepTime,
    cookTime: parent.cookTime,
    servings: parent.servings,
    difficulty: parent.difficulty,
    category: parent.category,
    dietType: dto.goals.includes('vegan') ? 'Vegan' : parent.dietType,
    cuisine: parent.cuisine,
    tags: [...parentTags, 'variant', ...dto.goals.map((g) => `${g}-variant`), `based-on:${recipe.id}`, tag].slice(0, 20),
    source: 'user',
    author: userId,
    variantOf: parent._id,
    nutrition: enrichment.nutrition,
    allergens: enrichment.allergens,
    dietTags: enrichment.dietTags,
    estimatedCost: enrichment.estimatedCost,
  });
  return { created: true, recipe: { _id: String(created._id), title: created.title } };
}
