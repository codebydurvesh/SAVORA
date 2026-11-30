import { apiHandler, parseBody } from '@/lib/api';
import { chefBody } from '@/features/pantry/schemas';
import { leftoverChef } from '@/features/pantry/server/chefService';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** One recipe from the items about to expire: AI with server-side guards, falling back to the Use-It-Up matcher. */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, chefBody);
    return leftoverChef({ ...body, userId: user!.id, ip, path: req.nextUrl.pathname });
  },
  { auth: 'required', rateLimit: { key: 'pantry:chef', limit: 4, windowSec: 60 } }
);
