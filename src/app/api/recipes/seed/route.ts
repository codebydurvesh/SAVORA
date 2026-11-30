import { z } from 'zod';
import { apiHandler, ok, parseQuery } from '@/lib/api';
import { seedSampleRecipes } from '@/lib/seed/recipes';
import { ensureSystemUser } from '@/lib/seed/users';

export const runtime = 'nodejs';

const querySchema = z.object({ force: z.enum(['true', 'false']).optional() });

/** POST /api/recipes/seed - admin only (was unauthenticated in the old backend). `?force=true` overwrites. */
export const POST = apiHandler(
  async (req) => {
    const { force } = parseQuery(req, querySchema);
    const system = await ensureSystemUser();
    const result = await seedSampleRecipes({ force: force === 'true', system });
    return ok(result, {
      status: 201,
      message: `${result.created} created, ${result.updated} updated, ${result.skipped} already present`,
    });
  },
  { auth: 'admin', rateLimit: { key: 'seed', limit: 5, windowSec: 60 } }
);
