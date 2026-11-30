import { apiHandler, parseBody } from '@/lib/api';
import { RL_WRITE } from '@/features/shopping-list/server/http';
import { completeSchema } from '@/features/shopping-list/server/schemas';
import { assertId, completeList } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/** POST /api/shopping-lists/[id]/complete - finish the trip; optionally move purchased items to the pantry (idempotent). */
export const POST = apiHandler<{ id: string }>(
  async (req, { user, params }) => {
    assertId(params.id);
    return completeList(user!.id, params.id, await parseBody(req, completeSchema));
  },
  { auth: 'required', rateLimit: RL_WRITE }
);
