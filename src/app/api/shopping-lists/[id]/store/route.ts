import { apiHandler } from '@/lib/api';
import { RL_READ } from '@/features/shopping-list/server/http';
import { assertId, storeView } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/** GET /api/shopping-lists/[id]/store - store matches and cart quantities for the list's items. */
export const GET = apiHandler<{ id: string }>(
  async (_req, { user, params }) => {
    assertId(params.id);
    return storeView(user!.id, params.id);
  },
  { auth: 'required', rateLimit: RL_READ }
);
