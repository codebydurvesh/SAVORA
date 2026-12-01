import { apiHandler, ok, parseBody } from '@/lib/api';
import { blockBodySchema } from '@/features/admin/server/schemas';
import { deleteAdminUser, setUserBlocked } from '@/features/admin/server/users';

export const runtime = 'nodejs';

/**
 * PATCH /api/admin/users/:id { blocked } - block (ends every session at once) or unblock. Never yourself, another admin
 * or the system account. Admin only.
 */
export const PATCH = apiHandler<{ id: string }>(
  async (req, { params, user, ip, requestId }) => {
    const { blocked } = await parseBody(req, blockBodySchema);
    const row = await setUserBlocked({ actor: user!, ip, requestId }, params.id, blocked);
    return ok({ user: row }, { message: blocked ? 'User blocked' : 'User unblocked' });
  },
  { auth: 'admin', rateLimit: { key: 'admin:users:update', limit: 30, windowSec: 60 } }
);

/** DELETE /api/admin/users/:id - removes the user and everything they own (same cascade as "delete my account"). Admin only. */
export const DELETE = apiHandler<{ id: string }>(
  async (_req, { params, user, ip, requestId }) => {
    await deleteAdminUser({ actor: user!, ip, requestId }, params.id);
    return ok({}, { message: 'User deleted' });
  },
  { auth: 'admin', rateLimit: { key: 'admin:users:delete', limit: 30, windowSec: 60 } }
);
