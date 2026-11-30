import { apiHandler, ok, parseBody, parseQuery } from '@/lib/api';
import { createItemsBody, listQuery } from '@/features/pantry/schemas';
import { createItems, listItems } from '@/features/pantry/server/pantryService';

export const runtime = 'nodejs';

/** ARCHITECTURE 8b contract: `data` is a BARE `PantryItem[]` (extra computed fields per item are fine). */
export const GET = apiHandler(
  async (req, { user }) => listItems(user!.id, parseQuery(req, listQuery)),
  { auth: 'required', rateLimit: { key: 'pantry:read', limit: 120, windowSec: 60 } }
);

export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, createItemsBody);
    const created = await createItems(user!.id, body.items);
    return ok({ created }, { status: 201 });
  },
  { auth: 'required', rateLimit: { key: 'pantry:write', limit: 60, windowSec: 60 } }
);
