import { z } from 'zod';
import { ApiError, apiHandler, ok, parseQuery } from '@/lib/api';
import { runSeedModules } from '@/lib/seed/runner';
import { coreSeedModule } from '@/lib/seed/modules/core';

export const runtime = 'nodejs';
export const maxDuration = 60;

const querySchema = z.object({ force: z.enum(['true', 'false']).optional() });

/**
 * POST /api/seed - admin only. Runs the CORE seed (users from SEED_* env vars, store ingredients, recipes).
 * Feature seed modules (src/lib/seed/modules/*) are discovered from the filesystem by `npm run seed`
 * (scripts/seed.ts); serverless bundles have no source tree, so only the core module runs here.
 */
export const POST = apiHandler(
  async (req) => {
    // Production hardening: the route does not exist unless explicitly enabled (ALLOW_SEED_ROUTE=true), even for admins.
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED_ROUTE !== 'true') throw new ApiError(404, 'Not found');
    const { force } = parseQuery(req, querySchema);
    const logs: string[] = [];
    const results = await runSeedModules([coreSeedModule], { force: force === 'true', log: (m) => logs.push(m) });
    return ok({ results, log: logs }, { status: 201, message: 'Seed finished' });
  },
  { auth: 'admin', rateLimit: { key: 'seed', limit: 5, windowSec: 60 } }
);
