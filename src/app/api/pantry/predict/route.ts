import { apiHandler, parseQuery } from '@/lib/api';
import { predictQuery } from '@/features/pantry/schemas';
import { predictFor } from '@/features/pantry/server/pantryService';

export const runtime = 'nodejs';

/** Expiry prediction preview for the add form (pure, no DB read). */
export const GET = apiHandler(async (req) => predictFor(parseQuery(req, predictQuery)), {
  auth: 'required',
  rateLimit: { key: 'pantry:predict', limit: 90, windowSec: 60 },
});
