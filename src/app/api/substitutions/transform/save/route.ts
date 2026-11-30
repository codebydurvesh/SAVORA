import { apiHandler, ok, parseBody } from '@/lib/api';
import { transformBodySchema } from '@/features/substitutions/lib/schemas';
import { saveVariant } from '@/features/substitutions/lib/variants';

export const runtime = 'nodejs';

/**
 * POST /api/substitutions/transform/save - re-computes the plan server-side (the client never supplies ingredient text)
 * and saves it as a NEW recipe variant (`variantOf` = parent). Idempotent: the same parent + goals + swaps returns the
 * existing variant with 200 / created:false.
 */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, transformBodySchema);
    const saved = await saveVariant(body, user!.id);
    return saved.created ? ok(saved, { status: 201, message: 'Variant saved' }) : ok(saved, { message: 'You already saved this variant' });
  },
  { auth: 'required', rateLimit: { key: 'subs:save', limit: 10, windowSec: 60 } }
);
