import { z } from 'zod';
import { apiHandler, parseObject } from '@/lib/api';
import { reindexRecipes } from '@/features/dietary/server/queries';

export const runtime = 'nodejs';
export const maxDuration = 60;

const Body = z.object({ dryRun: z.boolean().optional() }).strict();

/** POST /api/dietary/admin/reindex - recompute `allergens` / `dietTags` of every recipe with the current engine (admin only). */
export const POST = apiHandler(
  async (req) => {
    const raw = await req.json().catch(() => ({}));
    const { dryRun } = parseObject(raw ?? {}, Body);
    return reindexRecipes({ dryRun });
  },
  { auth: 'admin', rateLimit: { key: 'dietary:reindex', limit: 5, windowSec: 60 } }
);
