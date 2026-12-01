import type { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { ApiError, escapeRegex, isValidObjectId, parseObject, readFormData, type SessionUser } from '@/lib/api';
import { deleteImage, uploadImage } from '@/lib/cloudinary';
import { enrichRecipe } from '@/lib/food';
import { logSecurityEvent } from '@/lib/security/audit';
import { assertSafeImage } from '@/lib/security/upload';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import type { AdminRecipeDetail, AdminRecipeList, AdminRecipeRow } from '@/features/admin/types';
import {
  collectRecipeFields,
  createRecipeSchema,
  updateRecipeSchema,
  type recipeListQuerySchema,
} from './schemas';
import { paginationOf, toAdminRecipeDetail, toAdminRecipeRow, type RecipeDetailSource } from './serialize';

/** Cloudinary folder for recipes uploaded through the admin panel (public ids look like `savora/recipes/butter-chicken-a1b2`). */
export const ADMIN_RECIPE_FOLDER = 'savora/recipes';

export interface RecipeActionContext {
  admin: SessionUser;
  ip: string;
  userAgent?: string;
  requestId?: string;
}

// ------------------------------------------------------------------------------------------------------------ reading

/**
 * Likes / comments are projected to COUNTS inside the database: a list of 50 recipes must not ship every comment text
 * just to show a number. `$ifNull` keeps `$size` from throwing on documents that never had the array.
 */
const ROW_PROJECTION = {
  title: 1,
  description: 1,
  imageUrl: '$image.url',
  category: 1,
  dietType: 1,
  difficulty: 1,
  cuisine: 1,
  source: 1,
  author: 1,
  createdAt: 1,
  likeCount: { $size: { $ifNull: ['$likes', []] } },
  commentCount: { $size: { $ifNull: ['$comments', []] } },
};

const DETAIL_PROJECTION = {
  ...ROW_PROJECTION,
  'ingredients.name': 1,
  'ingredients.quantity': 1,
  'steps.stepNumber': 1,
  'steps.instruction': 1,
  prepTime: 1,
  cookTime: 1,
  servings: 1,
  tags: 1,
};

async function authorNames(authorIds: unknown[]): Promise<Map<string, string>> {
  const ids = [...new Set(authorIds.filter(Boolean).map(String))].filter(isValidObjectId).map((id) => new Types.ObjectId(id));
  if (!ids.length) return new Map();
  const users = await User.find({ _id: { $in: ids } }).select('name').lean();
  return new Map(users.map((u) => [String(u._id), u.name]));
}

async function runRecipeQuery(
  match: Record<string, unknown>,
  opts: { skip?: number; limit: number; detail?: boolean }
): Promise<Array<{ doc: RecipeDetailSource; authorName: string | undefined }>> {
  const docs = await Recipe.aggregate<RecipeDetailSource>([
    { $match: match },
    { $sort: { createdAt: -1, _id: -1 } }, // _id tie-break: stable pages when several recipes share a millisecond
    { $skip: opts.skip ?? 0 },
    { $limit: opts.limit },
    { $project: opts.detail ? DETAIL_PROJECTION : ROW_PROJECTION },
  ]);
  const names = await authorNames(docs.map((d) => d.author));
  return docs.map((doc) => ({ doc, authorName: doc.author ? names.get(String(doc.author)) : undefined }));
}

/** Newest-first rows (used by the list endpoint and by the overview's "recent recipes"). */
export async function findRecipeRows(match: Record<string, unknown>, opts: { skip?: number; limit: number }): Promise<AdminRecipeRow[]> {
  const rows = await runRecipeQuery(match, opts);
  return rows.map(({ doc, authorName }) => toAdminRecipeRow(doc, authorName));
}

export async function listAdminRecipes(q: z.infer<typeof recipeListQuerySchema>): Promise<AdminRecipeList> {
  const match: Record<string, unknown> = {};
  if (q.category) match.category = q.category;
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    match.$or = [{ title: rx }, { description: rx }];
  }
  const [items, total] = await Promise.all([
    findRecipeRows(match, { skip: (q.page - 1) * q.limit, limit: q.limit }),
    Recipe.countDocuments(match),
  ]);
  return { items, pagination: paginationOf(total, q.page, q.limit) };
}

function requireId(id: string): Types.ObjectId {
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid recipe ID format');
  return new Types.ObjectId(id);
}

async function findRow(_id: Types.ObjectId): Promise<AdminRecipeRow> {
  const [row] = await findRecipeRows({ _id }, { limit: 1 });
  if (!row) throw new ApiError(404, 'Recipe not found');
  return row;
}

export async function getAdminRecipeDetail(id: string): Promise<AdminRecipeDetail> {
  const _id = requireId(id);
  const [found] = await runRecipeQuery({ _id }, { limit: 1, detail: true });
  if (!found) throw new ApiError(404, 'Recipe not found');
  return toAdminRecipeDetail(found.doc, found.authorName);
}

// ----------------------------------------------------------------------------------------------------------- writing

function pickImageFile(form: FormData): File | null {
  const file = form.get('image');
  return file instanceof File && file.size > 0 ? file : null;
}

/** Nutrition / allergens / diet tags / cost. Never blocks a save: a failure just leaves the recipe un-enriched. */
function tryEnrich(ingredients: { name: string; quantity: string }[], servings: number): ReturnType<typeof enrichRecipe> | null {
  try {
    return enrichRecipe({ ingredients, servings });
  } catch (err) {
    console.error('[admin/recipes] enrichRecipe failed:', err);
    return null;
  }
}

/**
 * POST /api/admin/recipes - multipart with an `image` file OR an `imageUrl` (https, CSP-allowed host).
 * Order: validate EVERY field (markup, ranges, imageUrl host) -> scan the file -> upload -> save. A request that fails
 * validation never reaches Cloudinary, and a failed save removes the fresh upload again.
 */
export async function createRecipeFromRequest(req: NextRequest, ctx: RecipeActionContext): Promise<AdminRecipeRow> {
  const form = await readFormData(req);
  const { fields } = collectRecipeFields(form);
  const input = parseObject(fields, createRecipeSchema);

  const file = pickImageFile(form);
  if (!file && !input.imageUrl) {
    throw new ApiError(400, 'Please provide an image or an imageUrl', { image: ['Recipe image is required'] });
  }
  if (file) await assertSafeImage(file, { ip: ctx.ip, path: '/api/admin/recipes', userId: ctx.admin.id, userAgent: ctx.userAgent });

  const uploaded = file ? await uploadImage(file, { folder: ADMIN_RECIPE_FOLDER, publicIdHint: input.title }) : null;
  const enrichment = tryEnrich(input.ingredients, input.servings);

  try {
    const recipe = await Recipe.create({
      title: input.title,
      description: input.description,
      image: uploaded ? { url: uploaded.url, publicId: uploaded.publicId } : { url: input.imageUrl },
      ingredients: enrichment?.ingredients ?? input.ingredients,
      steps: input.steps.map((s, i) => ({ stepNumber: i + 1, instruction: s.instruction })),
      prepTime: input.prepTime,
      cookTime: input.cookTime,
      servings: input.servings,
      difficulty: input.difficulty,
      category: input.category,
      dietType: input.dietType,
      cuisine: input.cuisine,
      tags: input.tags ?? [],
      source: 'user',
      author: ctx.admin.id,
      ...(enrichment
        ? {
            nutrition: enrichment.nutrition,
            allergens: enrichment.allergens,
            dietTags: enrichment.dietTags,
            estimatedCost: enrichment.estimatedCost,
          }
        : {}),
    });
    return await findRow(recipe._id);
  } catch (err) {
    if (uploaded) await deleteImage(uploaded.publicId); // do not leave an orphaned upload behind
    throw err;
  }
}

/**
 * PUT /api/admin/recipes/:id - multipart. Partial update: a field that is sent is validated and replaced, a field that
 * is left out stays. `cuisine` / `tags` sent blank are cleared. A new `image` file or `imageUrl` replaces the picture;
 * the old Cloudinary upload (never a seed image) is deleted only AFTER the new state is saved.
 * Nutrition / allergens / cost are recomputed whenever ingredients or servings change.
 */
export async function updateRecipeFromRequest(req: NextRequest, id: string, ctx: RecipeActionContext): Promise<AdminRecipeRow> {
  const _id = requireId(id);
  const form = await readFormData(req);
  const { fields, clear } = collectRecipeFields(form);
  const input = parseObject(fields, updateRecipeSchema);
  const file = pickImageFile(form);

  const recipe = await Recipe.findById(_id);
  if (!recipe) throw new ApiError(404, 'Recipe not found');

  if (file) await assertSafeImage(file, { ip: ctx.ip, path: `/api/admin/recipes/${id}`, userId: ctx.admin.id, userAgent: ctx.userAgent });

  const oldImage = { url: recipe.image?.url, publicId: recipe.image?.publicId };
  const swapByUrl = !file && !!input.imageUrl && input.imageUrl !== oldImage.url;
  const uploaded = file ? await uploadImage(file, { folder: ADMIN_RECIPE_FOLDER, publicIdHint: input.title ?? recipe.title }) : null;
  try {
    if (input.title !== undefined) recipe.title = input.title;
    if (input.description !== undefined) recipe.description = input.description;
    if (input.steps !== undefined) recipe.steps = input.steps.map((s, i) => ({ stepNumber: i + 1, instruction: s.instruction }));
    if (input.prepTime !== undefined) recipe.prepTime = input.prepTime;
    if (input.cookTime !== undefined) recipe.cookTime = input.cookTime;
    if (input.servings !== undefined) recipe.servings = input.servings;
    if (input.difficulty !== undefined) recipe.difficulty = input.difficulty;
    if (input.category !== undefined) recipe.category = input.category;
    if (input.dietType !== undefined) recipe.dietType = input.dietType;
    if (input.cuisine !== undefined) recipe.cuisine = input.cuisine;
    else if (clear.cuisine) recipe.set('cuisine', undefined);
    if (input.tags !== undefined) recipe.tags = input.tags;
    else if (clear.tags) recipe.tags = [];

    // the whole object is assigned: setting only `image.url` would leave a stale `publicId` behind when switching to an imageUrl
    if (uploaded) recipe.set('image', { url: uploaded.url, publicId: uploaded.publicId });
    else if (swapByUrl) recipe.set('image', { url: input.imageUrl });

    if (input.ingredients !== undefined || input.servings !== undefined) {
      const lines = input.ingredients ?? recipe.ingredients.map((i) => ({ name: i.name, quantity: i.quantity }));
      const enrichment = tryEnrich(lines, recipe.servings);
      if (enrichment) {
        recipe.set('ingredients', enrichment.ingredients);
        recipe.set('nutrition', enrichment.nutrition);
        recipe.allergens = enrichment.allergens;
        recipe.dietTags = enrichment.dietTags;
        recipe.set('estimatedCost', enrichment.estimatedCost);
      } else if (input.ingredients !== undefined) {
        // new ingredients but no enrichment: stale allergen / nutrition data would be wrong (and allergens are a safety signal)
        recipe.set('ingredients', input.ingredients);
        recipe.set('nutrition', undefined);
        recipe.set('estimatedCost', undefined);
        recipe.allergens = [];
        recipe.dietTags = [];
      }
    }

    await recipe.save();
  } catch (err) {
    if (uploaded) await deleteImage(uploaded.publicId); // the new picture was never saved: do not orphan it
    throw err;
  }

  if ((uploaded || swapByUrl) && oldImage.publicId && recipe.source !== 'seed') await deleteImage(oldImage.publicId);
  return findRow(_id);
}

/** DELETE /api/admin/recipes/:id */
export async function deleteAdminRecipe(id: string, ctx: RecipeActionContext): Promise<void> {
  const _id = requireId(id);
  const recipe = await Recipe.findById(_id).select('source image.publicId').lean();
  if (!recipe) throw new ApiError(404, 'Recipe not found');

  await Recipe.deleteOne({ _id });
  await User.updateMany({ favorites: _id }, { $pull: { favorites: _id } });
  // seeded recipes point at external stock photos; only uploads live in Cloudinary
  if (recipe.image?.publicId && recipe.source !== 'seed') await deleteImage(recipe.image.publicId);

  await logSecurityEvent({
    type: 'admin_action',
    severity: 'low',
    ip: ctx.ip,
    path: `/api/admin/recipes/${id}`,
    method: 'DELETE',
    userId: ctx.admin.id,
    blocked: false,
    requestId: ctx.requestId,
    details: { action: 'recipe_deleted', actorId: ctx.admin.id, recipeId: id, source: recipe.source },
  });
}
