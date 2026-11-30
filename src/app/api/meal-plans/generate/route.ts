import { apiHandler, ok, parseBody } from '@/lib/api';
import { GenerateSchema } from '@/features/meal-planner/lib/schemas';
import { assertSafeTheme, generatePlan } from '@/features/meal-planner/lib/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/meal-plans/generate - builds a 7-day plan with the optimiser (or the AI planner + optimiser) and saves
 * it as a plan (`dryRun: true` returns the preview without saving). Responds with the plan, its analysis, the
 * feasibility report and `meta` ({ engine: 'ai' | 'rules', seed, convergence stats ... }).
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, GenerateSchema);
    if (body.mode === 'ai') await assertSafeTheme(body.theme, { ip, path: '/api/meal-plans/generate', userAgent: req.headers.get('user-agent') ?? undefined });
    const result = await generatePlan(user!.id, body);
    return ok(result, { status: body.dryRun ? 200 : 201 });
  },
  { auth: 'required', rateLimit: { key: 'meal-planner:generate', limit: 10, windowSec: 60 } }
);
