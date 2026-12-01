import { apiHandler } from '@/lib/api';
import { getAdminOverview } from '@/features/admin/server/overview';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/admin/overview - totals, recipes per category, recent users / recipes. Admin only. */
export const GET = apiHandler(async () => getAdminOverview(), {
  auth: 'admin',
  rateLimit: { key: 'admin:overview', limit: 60, windowSec: 60 },
});
