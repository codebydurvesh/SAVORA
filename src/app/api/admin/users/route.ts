import { apiHandler, parseQuery } from '@/lib/api';
import { userListQuerySchema } from '@/features/admin/server/schemas';
import { listAdminUsers } from '@/features/admin/server/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/admin/users?search&status=all|active|blocked&page&limit - newest first. Admin only. */
export const GET = apiHandler(async (req) => listAdminUsers(parseQuery(req, userListQuerySchema)), {
  auth: 'admin',
  rateLimit: { key: 'admin:users:list', limit: 60, windowSec: 60 },
});
