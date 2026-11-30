import { apiHandler } from '@/lib/api';
import { RL_AI, parseOptionalBody } from '@/features/shopping-list/server/http';
import { suggestionsBodySchema } from '@/features/shopping-list/server/schemas';
import { assertId } from '@/features/shopping-list/server/service';
import { suggestForList } from '@/features/shopping-list/server/suggest';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** POST /api/shopping-lists/[id]/suggestions - "Did you forget?" (rules + AI top-up; `meta.engine` says which ran). */
export const POST = apiHandler<{ id: string }>(
  async (req, { user, params, ip }) => {
    assertId(params.id);
    const body = await parseOptionalBody(req, suggestionsBodySchema);
    return suggestForList(
      params.id,
      { userId: user!.id, ip, path: req.nextUrl.pathname, userAgent: req.headers.get('user-agent') ?? undefined },
      { refresh: body.refresh }
    );
  },
  { auth: 'required', rateLimit: RL_AI }
);
