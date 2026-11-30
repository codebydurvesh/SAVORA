import { apiHandler, parseBody } from '@/lib/api';
import { RL_WRITE } from '@/features/shopping-list/server/http';
import { addItemSchema, bulkItemsSchema } from '@/features/shopping-list/server/schemas';
import { addItemToList, assertId, bulkCheck } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

type P = { id: string };

/** POST /api/shopping-lists/[id]/items - add an item ({ text: "2 kg onions" } or structured). The same food merges. */
export const POST = apiHandler<P>(
  async (req, { user, params }) => {
    assertId(params.id);
    return addItemToList(user!.id, params.id, await parseBody(req, addItemSchema));
  },
  { auth: 'required', rateLimit: RL_WRITE }
);

/** PATCH /api/shopping-lists/[id]/items - bulk check / uncheck (ids, a whole aisle, or everything). */
export const PATCH = apiHandler<P>(
  async (req, { user, params }) => {
    assertId(params.id);
    return bulkCheck(user!.id, params.id, await parseBody(req, bulkItemsSchema));
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
