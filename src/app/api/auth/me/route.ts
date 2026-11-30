import { ApiError, apiHandler, ok } from '@/lib/api';
import { clearAuthCookies, toAuthUser, verifyPassword } from '@/lib/auth';
import { parseAuthBody } from '@/lib/auth/parse';
import { deleteAccountSchema } from '@/lib/auth/schemas';
import { deleteUserData } from '@/lib/security/account-delete';
import { DEVICE_COOKIE } from '@/lib/security/device';
import { logSecurityEvent } from '@/lib/security/audit';
import { User } from '@/models/User';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = apiHandler(
  async (_req, { user }) => {
    const doc = await User.findById(user!.id).lean();
    if (!doc) throw new ApiError(401, 'Authentication required');
    return { user: toAuthUser(doc) };
  },
  { auth: 'required' }
);

/**
 * DELETE /api/auth/me { password } - deletes the account and everything it owns (recipes, comments, likes, pantry,
 * plans, lists, chats, sessions, trusted devices). The password is re-confirmed. This is also how the attack
 * simulator removes its `@savora.test` accounts.
 */
export const DELETE = apiHandler(
  async (req, { user, ip, requestId }) => {
    const { password } = await parseAuthBody(req, deleteAccountSchema, { ip, requestId });
    const doc = await User.findById(user!.id).select('+password');
    // 403 (not 401): a 401 would make the browser client try to refresh the session
    if (!doc || !(await verifyPassword(password, doc.password))) throw new ApiError(403, 'Password is incorrect');

    const summary = await deleteUserData(String(doc._id));
    await logSecurityEvent({
      type: 'admin_action',
      severity: 'low',
      ip,
      path: '/api/auth/me',
      method: 'DELETE',
      email: doc.email,
      blocked: false,
      requestId,
      details: { action: 'account_deleted', ...summary },
    });

    const res = ok({ deleted: true }, { message: 'Account deleted' });
    clearAuthCookies(res);
    res.cookies.set(DEVICE_COOKIE, '', { httpOnly: true, path: '/api/auth', maxAge: 0 });
    return res;
  },
  { auth: 'required', rateLimit: { key: 'auth:delete', limit: 5, windowSec: 600 }, shield: 'strict', maxBodyBytes: 4096 }
);
