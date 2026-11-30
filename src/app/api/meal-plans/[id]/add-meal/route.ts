import { apiHandler, parseBody } from '@/lib/api';
import { AddMealSchema } from '@/features/meal-planner/lib/schemas';
import { addMeal } from '@/features/meal-planner/lib/service';

export const runtime = 'nodejs';

/**
 * POST /api/meal-plans/:id/add-meal (ARCHITECTURE 8b): `{ dayIndex, slot, recipeId, servings? }` -> the updated plan.
 * Replaces the slot's meal (409 if it is locked); costs / nutrition / totals are recomputed from the recipe, never
 * trusted from the client. Added meals are locked by default so "re-optimise" keeps them.
 */
export const POST = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    const body = await parseBody(req, AddMealSchema);
    return addMeal(user!.id, params.id, body);
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:write', limit: 30, windowSec: 60 } }
);
