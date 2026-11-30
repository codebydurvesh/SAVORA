import { apiHandler, parseBody } from '@/lib/api';
import { parseBodySchema } from '@/features/pantry/schemas';
import { parseText } from '@/features/pantry/server/parseService';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** Quick-add parser: rules first; the AI branch (own `pantry:ai` limit inside the service) only handles unresolved rows. */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, parseBodySchema);
    return parseText({ text: body.text, useAi: body.useAi, userId: user!.id, ip, path: req.nextUrl.pathname });
  },
  { auth: 'required', rateLimit: { key: 'pantry:parse', limit: 20, windowSec: 60 } }
);
