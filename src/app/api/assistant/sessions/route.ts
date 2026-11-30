import { z } from 'zod';
import { apiHandler, objectIdSchema, parseQuery } from '@/lib/api';
import { toSessionDTO, toSummary } from '@/features/cooking-assistant/lib/sessions';
import { ChatSession } from '@/models/ChatSession';

const query = z.object({
  recipeId: objectIdSchema.optional(),
  scope: z.enum(['general']).optional(),
  limit: z.coerce.number().int().min(1).max(40).default(20),
  expand: z.enum(['latest']).optional(),
});

/** GET /api/assistant/sessions - the caller's conversations (newest first). `expand=latest` also returns the newest one with messages. */
export const GET = apiHandler(
  async (req, { user }) => {
    const q = parseQuery(req, query);
    const filter: Record<string, unknown> = { user: user!.id };
    if (q.recipeId) filter.recipe = q.recipeId;
    else if (q.scope === 'general') filter.recipe = { $exists: false };

    const docs = await ChatSession.find(filter)
      .sort({ lastMessageAt: -1 })
      .limit(q.limit)
      .select('title surface recipe recipeTitle lastMessageAt messageCount')
      .slice('messages', -1)
      .lean();
    const sessions = docs.map((d) => toSummary(d));

    let latest = null;
    if (q.expand === 'latest' && docs[0]) {
      const full = await ChatSession.findOne({ _id: docs[0]._id, user: user!.id }).lean();
      latest = full ? toSessionDTO(full) : null;
    }
    return { sessions, ...(q.expand === 'latest' ? { latest } : {}) };
  },
  { auth: 'required', rateLimit: { key: 'assistant:read', limit: 60, windowSec: 60 } }
);
