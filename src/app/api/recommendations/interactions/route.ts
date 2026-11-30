import { apiHandler, parseBody, parseQuery } from '@/lib/api';
import { interactionsBodySchema, undoQuerySchema } from '@/features/recommendations/schemas';
import { logInteractions, undoDismiss } from '@/features/recommendations/server/interactions';

export const runtime = 'nodejs';

const rateLimit = { key: 'recommendations:log', limit: 120, windowSec: 60 };

/** POST /api/recommendations/interactions - batch of implicit-feedback events (view / like / save / cook / dismiss). */
export const POST = apiHandler(
  async (req, { user }) => {
    const { events } = await parseBody(req, interactionsBodySchema);
    return logInteractions(user!.id, events);
  },
  { auth: 'required', rateLimit }
);

/** DELETE /api/recommendations/interactions?recipeId=&type=dismiss - undo "Not interested". */
export const DELETE = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, undoQuerySchema);
    return { removed: await undoDismiss(user!.id, q.recipeId) };
  },
  { auth: 'required', rateLimit }
);
