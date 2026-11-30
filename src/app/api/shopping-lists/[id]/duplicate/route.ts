import { apiHandler, ok } from '@/lib/api';
import { RL_WRITE, parseOptionalBody } from '@/features/shopping-list/server/http';
import { duplicateSchema } from '@/features/shopping-list/server/schemas';
import { assertId, duplicateList } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/** POST /api/shopping-lists/[id]/duplicate - copy a list (history -> reuse). Body optional. */
export const POST = apiHandler<{ id: string }>(
  async (req, { user, params }) => {
    assertId(params.id);
    const body = await parseOptionalBody(req, duplicateSchema);
    return ok(await duplicateList(user!.id, params.id, body), { status: 201 });
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
