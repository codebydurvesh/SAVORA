import { ApiError, apiHandler, isValidObjectId, parseBody } from '@/lib/api';
import { resolveBody } from '@/features/pantry/schemas';
import { resolveItem } from '@/features/pantry/server/pantryService';

export const runtime = 'nodejs';

export const POST = apiHandler<{ id: string }>(
  async (req, { user, params }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(404, 'Pantry item not found');
    return resolveItem(user!.id, params.id, await parseBody(req, resolveBody));
  },
  { auth: 'required', rateLimit: { key: 'pantry:write', limit: 60, windowSec: 60 } }
);
