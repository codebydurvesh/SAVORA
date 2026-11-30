import { z } from 'zod';
import { apiHandler, ok, parseQuery } from '@/lib/api';
import { seedStoreIngredients } from '@/lib/seed/store';

export const runtime = 'nodejs';

const querySchema = z.object({ force: z.enum(['true', 'false']).optional() });

/** POST /api/ingredients/seed - admin only (was unauthenticated in the old backend). `?force=true` overwrites. */
export const POST = apiHandler(
  async (req) => {
    const { force } = parseQuery(req, querySchema);
    const result = await seedStoreIngredients({ force: force === 'true' });
    return ok(result, {
      status: 201,
      message: `${result.created} created, ${result.updated} updated, ${result.skipped} already present`,
    });
  },
  { auth: 'admin', rateLimit: { key: 'seed', limit: 5, windowSec: 60 } }
);
