import { ApiError, apiHandler, ok, parseBody } from '@/lib/api';
import { PatchPlanSchema } from '@/features/meal-planner/lib/schemas';
import { activatePlan, findOwnedPlan, loadRecipesByIds, saveMutated, viewOf, type PlanObj } from '@/features/meal-planner/lib/service';
import { recipeIdOf } from '@/features/meal-planner/lib/analysis';
import { MealPlan, type IPlanSettings } from '@/models/MealPlan';

export const runtime = 'nodejs';

/** GET /api/meal-plans/:id - the plan with an analysis recomputed against the CURRENT pantry. */
export const GET = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    const doc = await findOwnedPlan(user!.id, params.id);
    return viewOf(doc.toObject() as unknown as PlanObj);
  },
  { auth: 'required' }
);

/** PATCH /api/meal-plans/:id - rename, change status (activating demotes the other active plan), budget, targets, settings. */
export const PATCH = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    const patch = await parseBody(req, PatchPlanSchema);
    const doc = await findOwnedPlan(user!.id, params.id);
    const plain = doc.toObject() as unknown as PlanObj;

    if (patch.name) plain.name = patch.name;
    if (patch.budget) plain.budget = { weekly: patch.budget.weekly, currency: 'INR' };
    if (patch.targets) plain.targets = patch.targets;
    if (patch.settings) {
      const cur: IPlanSettings = plain.settings ?? {
        householdSize: 1,
        slots: ['breakfast', 'lunch', 'dinner'],
        priority: 'balanced',
        usePantry: true,
        fastDays: [],
        constraints: { dietType: 'none', allergens: [], dislikes: [] },
        mode: 'optimizer',
      };
      const { constraints, ...rest } = patch.settings;
      plain.settings = { ...cur, ...rest, constraints: { ...cur.constraints, ...(constraints ?? {}) } } as IPlanSettings;
    }

    const ids = plain.days.flatMap((d) => d.meals.map((m) => recipeIdOf(m as never))).filter((x): x is string => Boolean(x));
    await saveMutated(doc, plain, await loadRecipesByIds(ids));

    if (patch.status === 'active') await activatePlan(doc);
    else if (patch.status) {
      doc.status = patch.status;
      await doc.save();
    }
    return viewOf(doc.toObject() as unknown as PlanObj);
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:write', limit: 30, windowSec: 60 } }
);

/** DELETE /api/meal-plans/:id */
export const DELETE = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    const doc = await findOwnedPlan(user!.id, params.id);
    const res = await MealPlan.deleteOne({ _id: doc._id, user: user!.id });
    if (!res.deletedCount) throw new ApiError(404, 'Meal plan not found');
    return ok({ deleted: true }, { message: 'Plan deleted' });
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:write', limit: 30, windowSec: 60 } }
);
