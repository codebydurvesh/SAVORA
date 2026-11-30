import { z } from 'zod';
import { apiHandler, parseQuery } from '@/lib/api';
import { WINDOWS_HOURS, getOverview, type WindowHours } from '@/lib/security/stats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  hours: z.coerce
    .number()
    .refine((h) => (WINDOWS_HOURS as readonly number[]).includes(h), 'hours must be 1, 6, 24 or 168')
    .default(24),
});

/** GET /api/security/overview - one aggregated round trip for the whole dashboard (own rate-limit rule). Admin only. */
export const GET = apiHandler(
  async (req) => {
    const { hours } = parseQuery(req, querySchema);
    return getOverview(hours as WindowHours);
  },
  { auth: 'admin', rateLimit: { key: 'security:overview', limit: 30, windowSec: 60 } }
);
