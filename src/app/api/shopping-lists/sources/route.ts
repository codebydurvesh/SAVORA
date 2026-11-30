import { apiHandler, parseQuery } from '@/lib/api';
import { RL_READ } from '@/features/shopping-list/server/http';
import { loadSources } from '@/features/shopping-list/server/loaders';
import { sourcesQuerySchema } from '@/features/shopping-list/server/schemas';

export const runtime = 'nodejs';

/** GET /api/shopping-lists/sources?q= - the signed-in user's meal plans, favourites and a recipe search (Generate modal). */
export const GET = apiHandler(
  async (req, { user }) => {
    const { q } = parseQuery(req, sourcesQuerySchema);
    return loadSources(user!.id, q);
  },
  { auth: 'required', rateLimit: RL_READ }
);
