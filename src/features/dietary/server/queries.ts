/**
 * DB-touching dietary code (profile load/save, safe-recipe listing with live verification, tag reindex).
 * SERVER-ONLY: never import this from a client component.
 */
import type { FilterQuery } from 'mongoose';
import { enrichRecipe } from '@/lib/food/enrich';
import type { AllergenId, DietId, Nutrients } from '@/lib/food/types';
import { Recipe, type IRecipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { escapeRegExp } from '../lib/matching';
import { buildSafeRecipeFilter } from '../lib/recipe-filter';
import { hasConstraints, toMongoUpdate, withProfileDefaults } from '../lib/profile';
import type { ProfilePatch } from '../lib/profile';
import { analyzeRecipe, toBrief } from '../lib/safety-score';
import type { ProfileDTO, SafeRecipe, SafeRecipesResponse } from '../types';

export async function loadProfile(userId: string): Promise<ProfileDTO> {
  const doc = await User.findById(userId).select('profile').lean<{ profile?: Partial<ProfileDTO> }>();
  return withProfileDefaults(doc?.profile);
}

/** Dotted-path `$set` / `$unset` (never overwrites the profile object), then returns the merged profile. */
export async function saveProfile(userId: string, patch: ProfilePatch): Promise<ProfileDTO> {
  const update = toMongoUpdate(patch);
  if (Object.keys(update).length > 0) await User.updateOne({ _id: userId }, update, { runValidators: true });
  return loadProfile(userId);
}

/**
 * Mongo filter that hides recipes unsafe for this user (null when the profile has nothing to filter on).
 * Used by the Phase D wiring of `GET /api/recipes?safeFor=me` (see lib/recipe-filter.ts for usage).
 */
export async function getSafeFilterForUser(userId: string): Promise<FilterQuery<IRecipe> | null> {
  const profile = await loadProfile(userId);
  if (!hasConstraints(profile)) return null;
  return buildSafeRecipeFilter(profile).filter as FilterQuery<IRecipe> | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Safe-for-me recipe browser
// ---------------------------------------------------------------------------------------------------------------------

interface LeanRecipe {
  _id: { toString(): string };
  title: string;
  description?: string;
  image?: { url?: string };
  category?: string;
  prepTime?: number;
  cookTime?: number;
  servings?: number;
  allergens?: AllergenId[];
  dietTags?: DietId[];
  ingredients?: { name: string; quantity?: string }[];
  nutrition?: { perServing?: Nutrients };
}

const PROJECTION = 'title description image.url category prepTime cookTime servings allergens dietTags ingredients.name ingredients.quantity nutrition.perServing createdAt';

export interface ListParams {
  mode: 'safe' | 'all';
  category?: string;
  search?: string;
  sort: 'newest' | 'safety';
  minScore?: number;
  diet?: DietId | 'none';
  strictIntolerances?: boolean;
  page: number;
  limit: number;
}

function textFilter(p: ListParams): Record<string, unknown>[] {
  const and: Record<string, unknown>[] = [];
  if (p.category) and.push({ category: p.category });
  if (p.search) {
    const re = { $regex: escapeRegExp(p.search), $options: 'i' };
    and.push({ $or: [{ title: re }, { description: re }] });
  }
  return and;
}

function toSafeRecipe(doc: LeanRecipe, safety: SafeRecipe['safety']): SafeRecipe {
  return {
    _id: String(doc._id),
    title: doc.title,
    description: doc.description ?? '',
    image: { url: doc.image?.url ?? '' },
    category: doc.category ?? '',
    prepTime: doc.prepTime ?? 0,
    cookTime: doc.cookTime ?? 0,
    servings: doc.servings ?? 1,
    allergens: doc.allergens ?? [],
    dietTags: doc.dietTags ?? [],
    ...(doc.nutrition?.perServing ? { calories: Math.round(doc.nutrition.perServing.calories) } : {}),
    safety,
  };
}

/**
 * mode=safe: Mongo pushdown (allergens / diet / dislikes) -> skip/limit -> LIVE re-verification of each document with
 *            the engine; documents whose stored tags were stale (certain/likely allergen hit or strict-diet violation)
 *            are dropped and counted in `droppedByVerification`.
 * mode=all:  scan <= 200 newest matching recipes, score all, sort, paginate in memory.
 */
export async function listSafeRecipes(profile: ProfileDTO, p: ListParams): Promise<SafeRecipesResponse> {
  const { filter, pushdown } = buildSafeRecipeFilter(profile, { strictIntolerances: p.strictIntolerances, dietOverride: p.diet });
  const diet = p.diet ?? profile.dietType;
  const opts = { strictIntolerances: p.strictIntolerances, dietOverride: p.diet };
  const and = textFilter(p);
  let dropped = 0;

  if (p.mode === 'safe') {
    const query = { $and: [...and, ...(filter ? [filter] : [])] };
    const q = query.$and.length ? query : {};
    const total = await Recipe.countDocuments(q);
    const docs = await Recipe.find(q).select(PROJECTION).sort({ createdAt: -1 }).skip((p.page - 1) * p.limit).limit(p.limit).lean<LeanRecipe[]>();
    const recipes: SafeRecipe[] = [];
    for (const d of docs) {
      const report = analyzeRecipe({ title: d.title, servings: d.servings, ingredients: d.ingredients ?? [], nutrition: d.nutrition }, profile, opts);
      const dietBroken = report.diet.compliant === false && report.diet.required !== null && report.diet.violations.some((v) => v.ingredient !== '(recipe)');
      if (report.warnings.some((w) => w.severity === 'danger' && w.kind === 'allergen') || dietBroken) {
        dropped++;
        continue;
      }
      if (p.minScore !== undefined && report.score < p.minScore) continue;
      recipes.push(toSafeRecipe(d, toBrief(report)));
    }
    return { recipes, pagination: { page: p.page, limit: p.limit, total, pages: Math.max(1, Math.ceil(total / p.limit)) }, filter: { mode: 'safe', pushdown, droppedByVerification: dropped, diet }, meta: { engine: 'rules' } };
  }

  const q = and.length ? { $and: and } : {};
  const docs = await Recipe.find(q).select(PROJECTION).sort({ createdAt: -1 }).limit(200).lean<LeanRecipe[]>();
  let scored = docs.map((d) => ({ d, report: analyzeRecipe({ title: d.title, servings: d.servings, ingredients: d.ingredients ?? [], nutrition: d.nutrition }, profile, opts) }));
  if (p.minScore !== undefined) scored = scored.filter((s) => s.report.score >= (p.minScore as number));
  if (p.sort === 'safety') scored.sort((a, b) => b.report.score - a.report.score);
  const total = scored.length;
  const slice = scored.slice((p.page - 1) * p.limit, p.page * p.limit);
  return {
    recipes: slice.map((s) => toSafeRecipe(s.d, toBrief(s.report))),
    pagination: { page: p.page, limit: p.limit, total, pages: Math.max(1, Math.ceil(total / p.limit)) },
    filter: { mode: 'all', pushdown, droppedByVerification: 0, diet },
    meta: { engine: 'rules' },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reindex
// ---------------------------------------------------------------------------------------------------------------------

/** Recompute `allergens` + `dietTags` of every recipe with the current engine (bulkWrite in batches of 100). */
export async function reindexRecipes(opts: { dryRun?: boolean } = {}): Promise<{ scanned: number; updated: number; tookMs: number }> {
  const started = Date.now();
  let scanned = 0;
  let updated = 0;
  const cursor = Recipe.find({}).select('ingredients servings allergens dietTags').lean<{ _id: unknown; ingredients?: { name: string; quantity: string }[]; servings?: number; allergens?: string[]; dietTags?: string[] }[]>().cursor();
  let ops: Parameters<typeof Recipe.bulkWrite>[0] = [];
  const flush = async () => {
    if (ops.length && !opts.dryRun) await Recipe.bulkWrite(ops, { ordered: false });
    ops = [];
  };
  for await (const doc of cursor) {
    scanned++;
    const e = enrichRecipe({ ingredients: (doc.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity })), servings: doc.servings ?? 1 });
    const same = JSON.stringify([...(doc.allergens ?? [])].sort()) === JSON.stringify([...e.allergens].sort()) && JSON.stringify([...(doc.dietTags ?? [])].sort()) === JSON.stringify([...e.dietTags].sort());
    if (same) continue;
    updated++;
    ops.push({ updateOne: { filter: { _id: doc._id as never }, update: { $set: { allergens: e.allergens, dietTags: e.dietTags } } } });
    if (ops.length >= 100) await flush();
  }
  await flush();
  return { scanned, updated, tookMs: Date.now() - started };
}
