import { apiHandler, parseBody } from '@/lib/api';
import { cookBody } from '@/features/pantry/schemas';
import { cookRecipe } from '@/features/pantry/server/cookService';

export const runtime = 'nodejs';

/** "I cooked this": preview (`dryRun`) or apply a FIFO deduction of the recipe's ingredients from the pantry. */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, cookBody);
    return cookRecipe(user!.id, body);
  },
  { auth: 'required', rateLimit: { key: 'pantry:write', limit: 60, windowSec: 60 } }
);
