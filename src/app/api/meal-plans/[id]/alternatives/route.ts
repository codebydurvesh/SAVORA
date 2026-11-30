import { apiHandler, parseQuery } from '@/lib/api';
import { AltQuerySchema } from '@/features/meal-planner/lib/schemas';
import { alternativesFor, findOwnedPlan, type PlanObj } from '@/features/meal-planner/lib/service';

export const runtime = 'nodejs';

/** GET /api/meal-plans/:id/alternatives?dayIndex=&slot=&limit= - top-N replacements ranked by the exact change in J. */
export const GET = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    const q = parseQuery(req, AltQuerySchema);
    const doc = await findOwnedPlan(user!.id, params.id);
    const alternatives = await alternativesFor(user!.id, doc.toObject() as unknown as PlanObj, q.dayIndex, q.slot, q.limit);
    return { alternatives };
  },
  { auth: 'required' }
);
