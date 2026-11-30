import { apiHandler, ok, parseBody } from '@/lib/api';
import { chefBodySchema } from '@/features/recommendations/schemas';
import { runChef } from '@/features/recommendations/server/chef';
import { guardFreeText } from '@/features/recommendations/server/guard';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/recommendations/chef - AI Chef: creates, validates, enriches and saves a brand-new recipe
 * (`source: 'ai'`). 201 with the recipe; 200 with `recipe: null` + suggestions when AI is unavailable / too slow.
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, chefBodySchema);
    const text = [...body.ingredients, body.cuisine ?? '', body.notes ?? ''].join(', ');
    await guardFreeText(text, { ip, path: new URL(req.url).pathname, userAgent: req.headers.get('user-agent') ?? undefined, email: user!.email });
    const result = await runChef(body, user!.id);
    return ok(result.data, { status: result.status, message: result.status === 201 ? 'Recipe created' : undefined });
  },
  { auth: 'required', rateLimit: { key: 'recommendations:chef', limit: 3, windowSec: 60 } }
);
