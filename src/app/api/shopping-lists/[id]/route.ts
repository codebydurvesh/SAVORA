import { apiHandler, parseBody } from '@/lib/api';
import { RL_READ, RL_WRITE } from '@/features/shopping-list/server/http';
import { patchListSchema } from '@/features/shopping-list/server/schemas';
import { assertId, deleteList, getList, patchList } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

type P = { id: string };

export const GET = apiHandler<P>(
  async (_req, { user, params }) => {
    assertId(params.id);
    return getList(user!.id, params.id);
  },
  { auth: 'required', rateLimit: RL_READ }
);

export const PATCH = apiHandler<P>(
  async (req, { user, params }) => {
    assertId(params.id);
    return patchList(user!.id, params.id, await parseBody(req, patchListSchema));
  },
  { auth: 'required', rateLimit: RL_WRITE }
);

export const DELETE = apiHandler<P>(
  async (_req, { user, params }) => {
    assertId(params.id);
    await deleteList(user!.id, params.id);
    return { deleted: true };
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
