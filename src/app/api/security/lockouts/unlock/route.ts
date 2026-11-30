import { z } from 'zod';
import { ApiError, apiHandler, objectIdSchema, parseBody } from '@/lib/api';
import { logSecurityEvent } from '@/lib/security/audit';
import { unlockById } from '@/lib/security/lockout';

export const runtime = 'nodejs';

const bodySchema = z.object({ id: objectIdSchema }).strict();

/** POST /api/security/lockouts/unlock { id } - forgets one lock and its strike history. Audited as `admin_action`. Admin only. */
export const POST = apiHandler(
  async (req, { user, ip, requestId }) => {
    const { id } = await parseBody(req, bodySchema);
    const unlocked = await unlockById(id);
    if (!unlocked) throw new ApiError(404, 'Lock not found (it may have expired already)');
    await logSecurityEvent({
      type: 'admin_action',
      severity: 'low',
      ip,
      path: '/api/security/lockouts/unlock',
      method: 'POST',
      userId: user!.id,
      email: user!.email,
      blocked: false,
      requestId,
      details: { action: 'unlock', lockId: id },
    });
    return { unlocked: true };
  },
  { auth: 'admin', rateLimit: { key: 'security:read', limit: 60, windowSec: 60 } }
);
