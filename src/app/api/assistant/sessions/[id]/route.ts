import { ApiError, apiHandler, isValidObjectId } from '@/lib/api';
import { toSessionDTO } from '@/features/cooking-assistant/lib/sessions';
import { ChatSession } from '@/models/ChatSession';

type Params = { id: string };
const READ_LIMIT = { key: 'assistant:read', limit: 60, windowSec: 60 };

function owned(id: string): void {
  // a malformed id and somebody else's id both look like "not found"
  if (!isValidObjectId(id)) throw new ApiError(404, 'Conversation not found');
}

/** GET /api/assistant/sessions/[id] - one conversation with its messages (owner only). */
export const GET = apiHandler<Params>(
  async (_req, { params, user }) => {
    owned(params.id);
    const doc = await ChatSession.findOne({ _id: params.id, user: user!.id }).lean();
    if (!doc) throw new ApiError(404, 'Conversation not found');
    return { session: toSessionDTO(doc) };
  },
  { auth: 'required', rateLimit: READ_LIMIT }
);

/** DELETE /api/assistant/sessions/[id] */
export const DELETE = apiHandler<Params>(
  async (_req, { params, user }) => {
    owned(params.id);
    const res = await ChatSession.deleteOne({ _id: params.id, user: user!.id });
    if (res.deletedCount === 0) throw new ApiError(404, 'Conversation not found');
    return { deleted: true };
  },
  { auth: 'required', rateLimit: READ_LIMIT }
);
