import { z } from 'zod';
import { apiHandler, ok, parseQuery } from '@/lib/api';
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
    const { force } = parseQuery(req, querySchema);
    const logs: string[] = [];
    const results = await runSeedModules([coreSeedModule], { force: force === 'true', log: (m) => logs.push(m) });
    return ok({ results, log: logs }, { status: 201, message: 'Seed finished' });
  },
  { auth: 'admin', rateLimit: { key: 'seed', limit: 5, windowSec: 60 } }
);
