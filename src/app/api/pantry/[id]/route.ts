import { ApiError, apiHandler, isValidObjectId, parseBody } from '@/lib/api';
import { updateItemSchema } from '@/features/pantry/schemas';
import { deleteItem, updateItem } from '@/features/pantry/server/pantryService';

export const runtime = 'nodejs';

const rule = { key: 'pantry:write', limit: 60, windowSec: 60 };

function idOf(id: string): string {
  if (!isValidObjectId(id)) throw new ApiError(404, 'Pantry item not found');
  return id;
}

export const PATCH = apiHandler<{ id: string }>(
  async (req, { user, params }) => updateItem(user!.id, idOf(params.id), await parseBody(req, updateItemSchema)),
  { auth: 'required', rateLimit: rule }
);

export const DELETE = apiHandler<{ id: string }>(
  async (_req, { user, params }) => {
    await deleteItem(user!.id, idOf(params.id));
    return { deleted: true };
  },
  { auth: 'required', rateLimit: rule }
);
