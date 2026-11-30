import { apiHandler } from '@/lib/api';
import { RL_READ } from '@/features/shopping-list/server/http';
import { loadInsights } from '@/features/shopping-list/server/insights';

export const runtime = 'nodejs';

/** GET /api/shopping-lists/insights - estimate accuracy over finished trips + frequently listed items. */
export const GET = apiHandler(async (_req, { user }) => loadInsights(user!.id), { auth: 'required', rateLimit: RL_READ });
