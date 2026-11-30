import { z } from 'zod';
import { apiHandler, parseQuery } from '@/lib/api';
import { EVENT_ID_RE } from '@/lib/security/ids';
import { listEvents } from '@/lib/security/stats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const refSchema = z.string().regex(EVENT_ID_RE, 'Invalid event reference');

const querySchema = z.object({
  after: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  type: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  blocked: z.enum(['true', 'false']).optional(),
  ip: z.string().max(64).optional(),
  ref: refSchema.optional(),
  /** comma separated references (<= 50): the attack simulator verifies a whole suite in one call */
  refs: z
    .string()
    .max(1200)
    .transform((s) =>
      s
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean)
    )
    .pipe(z.array(refSchema).max(50))
    .optional(),
});

/** GET /api/security/events - live feed / evidence lookup, newest first: `{ events[], cursor }`. Admin only. */
export const GET = apiHandler(
  async (req) => {
    const q = parseQuery(req, querySchema);
    return listEvents({
      after: q.after,
      limit: q.limit,
      type: q.type,
      severity: q.severity,
      blocked: q.blocked === undefined ? undefined : q.blocked === 'true',
      ip: q.ip,
      ref: q.ref,
      refs: q.refs,
    });
  },
  { auth: 'admin', rateLimit: { key: 'security:feed', limit: 90, windowSec: 60 } }
);
