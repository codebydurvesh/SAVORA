import { z } from 'zod';
import { ApiError, apiHandler, objectIdSchema, parseBody } from '@/lib/api';
import { applyPatch, ProfilePatchSchema, withProfileDefaults } from '@/features/dietary/lib/profile';
import { analyzeRecipe } from '@/features/dietary/lib/safety-score';
import type { RecipeInput } from '@/features/dietary/lib/safety-score';
import { loadProfile } from '@/features/dietary/server/queries';
import type { ProfileDTO } from '@/features/dietary/types';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

const ingredient = z.union([z.string().trim().min(1).max(200), z.object({ name: z.string().trim().min(1).max(120), quantity: z.string().max(60).optional() }).strict()]);

const Body = z
  .object({
    recipeId: objectIdSchema.optional(),
    ingredients: z.array(ingredient).min(1).max(80).optional(),
    servings: z.number().int().min(1).max(100).optional(),
    /** what-if profile (also lets guests try the checker) */
    profile: ProfilePatchSchema.optional(),
    strictIntolerances: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.recipeId || b.ingredients, { message: 'Provide recipeId or ingredients' });

/**
 * POST /api/dietary/check - rule-based safety report for a stored recipe or a pasted ingredient list.
 * Public (no AI, cheap); personal when the caller is logged in or sends a what-if `profile`.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, Body);

    let recipe: RecipeInput;
    if (body.recipeId) {
      const doc = await Recipe.findById(body.recipeId).select('title servings ingredients.name ingredients.quantity nutrition.perServing').lean();
      if (!doc) throw new ApiError(404, 'Recipe not found');
      recipe = { title: doc.title, servings: doc.servings, ingredients: doc.ingredients ?? [], nutrition: doc.nutrition ?? null };
    } else {
      recipe = { servings: body.servings, ingredients: body.ingredients ?? [] };
    }

    let profile: ProfileDTO | null = null;
    if (user) profile = await loadProfile(user.id);
    if (body.profile) profile = applyPatch(profile ?? withProfileDefaults(null), body.profile);

    return analyzeRecipe(recipe, profile, { strictIntolerances: body.strictIntolerances });
  },
  { auth: 'optional', rateLimit: { key: 'dietary:check', limit: 120, windowSec: 60 } }
);
