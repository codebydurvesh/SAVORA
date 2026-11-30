import { apiHandler, parseBody } from '@/lib/api';
import { calculateTargets } from '@/features/nutrition/lib/calculator';
import { calcInputs } from '@/features/nutrition/lib/schemas';

export const runtime = 'nodejs';

/** POST /api/nutrition/calculate - BMR / TDEE / targets / BMI. Pure maths, public. */
export const POST = apiHandler(async (req) => calculateTargets(await parseBody(req, calcInputs)), {
  rateLimit: { key: 'nutrition:calc', limit: 60, windowSec: 60 },
});
