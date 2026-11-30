import { apiHandler, ok, parseBody, parseQuery } from '@/lib/api';
import { CreatePlanSchema, ListQuerySchema } from '@/features/meal-planner/lib/schemas';
import { createEmptyPlan, summaryOf } from '@/features/meal-planner/lib/service';
import { MealPlan } from '@/models/MealPlan';

export const runtime = 'nodejs';

/** GET /api/meal-plans?status=&limit= - the caller's plans (summaries), newest first. The active plan is `?status=active&limit=1`. */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, ListQuerySchema);
    const filter: Record<string, unknown> = { user: user!.id };
    if (q.status) filter.status = q.status;
    const docs = await MealPlan.find(filter)
      .select('name weekStart dietType status generatedBy budget totals updatedAt')
      .sort({ updatedAt: -1 })
      .limit(q.limit)
      .lean();
    return docs.map((d) => summaryOf(d));
  },
  { auth: 'required' }
);

/** POST /api/meal-plans - an empty manual plan for a week. */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, CreatePlanSchema);
    const view = await createEmptyPlan(user!.id, body);
    return ok(view, { status: 201, message: 'Plan created' });
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:write', limit: 30, windowSec: 60 } }
);
