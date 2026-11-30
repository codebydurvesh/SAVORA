import { apiHandler, ok, parseBody } from '@/lib/api';
import { RL_GENERATE } from '@/features/shopping-list/server/http';
import { generateSchema } from '@/features/shopping-list/server/schemas';
import { generateList } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/**
 * POST /api/shopping-lists/generate (ARCHITECTURE 8b). Fully deterministic (no LLM): parse, scale, aggregate,
 * subtract pantry, round to pack sizes, price, group by aisle. Responds with the ShoppingList (incl. `_id`;
 * deep link `/shopping-list?list=<_id>`).
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, generateSchema);
    return ok(await generateList(user!.id, body), { status: 201 });
  },
  { auth: 'required', rateLimit: RL_GENERATE }
);
