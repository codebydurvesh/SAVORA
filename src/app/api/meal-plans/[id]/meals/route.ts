import { apiHandler, parseBody } from '@/lib/api';
import { MealPatchSchema } from '@/features/meal-planner/lib/schemas';
import { editMeal } from '@/features/meal-planner/lib/service';

export const runtime = 'nodejs';

/** PATCH /api/meal-plans/:id/meals - set / clear / lock / unlock / portion / custom for one (day, slot). */
export const PATCH = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    const body = await parseBody(req, MealPatchSchema);
    return editMeal(user!.id, params.id, { ...body, source: body.action === 'set' ? 'swap' : undefined });
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:write', limit: 30, windowSec: 60 } }
);
