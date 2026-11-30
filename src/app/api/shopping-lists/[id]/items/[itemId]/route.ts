import { apiHandler, parseBody } from '@/lib/api';
import { RL_WRITE } from '@/features/shopping-list/server/http';
import { patchItemSchema } from '@/features/shopping-list/server/schemas';
import { assertId, deleteItem, patchItem } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

type P = { id: string; itemId: string };

/** PATCH - checked / notes (atomic positional update) or quantity / storeIngredient (re-packs and re-prices). */
export const PATCH = apiHandler<P>(
  async (req, { user, params }) => {
    assertId(params.id);
    assertId(params.itemId, 'Item');
    return patchItem(user!.id, params.id, params.itemId, await parseBody(req, patchItemSchema));
  },
  { auth: 'required', rateLimit: RL_WRITE }
);

export const DELETE = apiHandler<P>(
  async (_req, { user, params }) => {
    assertId(params.id);
    assertId(params.itemId, 'Item');
    return deleteItem(user!.id, params.id, params.itemId);
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
