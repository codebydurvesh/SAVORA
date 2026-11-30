import { apiHandler, ok, parseBody, parseQuery } from '@/lib/api';
import { RL_READ, RL_WRITE } from '@/features/shopping-list/server/http';
import { createListSchema, listQuerySchema } from '@/features/shopping-list/server/schemas';
import { createList, listLists } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/** GET /api/shopping-lists?status=active|completed|archived|all - list summaries (history). */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, listQuerySchema);
    return listLists(user!.id, q.status, q.limit);
  },
  { auth: 'required', rateLimit: RL_READ }
);

/** POST /api/shopping-lists - create an empty list. */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, createListSchema);
    return ok(await createList(user!.id, body.name, body.budget), { status: 201 });
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
