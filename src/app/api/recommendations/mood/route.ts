import { apiHandler, parseBody } from '@/lib/api';
import { moodBodySchema } from '@/features/recommendations/schemas';
import { guardFreeText } from '@/features/recommendations/server/guard';
import { runMood } from '@/features/recommendations/server/mood';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/recommendations/mood - "something spicy and quick for a rainy evening".
 * The LLM turns the craving into structured filters (rule parser fallback); ranking is deterministic.
 * `{ filters }` re-runs a search after the user removed a chip, without any AI call.
 */
export const POST = apiHandler(
  async (req, { user, ip }) => {
    const body = await parseBody(req, moodBodySchema);
    if (body.query) {
      await guardFreeText(body.query, { ip, path: new URL(req.url).pathname, userAgent: req.headers.get('user-agent') ?? undefined, email: user!.email });
    }
    return runMood(user!.id, body);
  },
  { auth: 'required', rateLimit: { key: 'recommendations:mood', limit: 12, windowSec: 60 } }
);
