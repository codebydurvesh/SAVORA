import { apiHandler, ok, parseBody } from '@/lib/api';
import { ReoptimizeSchema } from '@/features/meal-planner/lib/schemas';
import { assertSafeTheme, findOwnedPlan, reoptimizePlan } from '@/features/meal-planner/lib/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/meal-plans/:id/reoptimize - lock-aware re-optimisation. `scope`: `unlocked` (everything not locked),
 * `day` (one day) or `meal` (one slot, never the same recipe again). Locked meals never change.
 */
export const POST = apiHandler<{ id: string }>(
  async (req, { params, user, ip }) => {
    const body = await parseBody(req, ReoptimizeSchema);
    if (body.settings?.mode === 'ai') {
      await assertSafeTheme(body.settings.theme, { ip, path: `/api/meal-plans/${params.id}/reoptimize`, userAgent: req.headers.get('user-agent') ?? undefined });
    }
    const doc = await findOwnedPlan(user!.id, params.id);
    return ok(await reoptimizePlan(user!.id, doc, body));
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:generate', limit: 10, windowSec: 60 } }
);
