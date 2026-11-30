import { apiHandler } from '@/lib/api';
import { listActiveLocks } from '@/lib/security/lockout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/security/lockouts - active pair / IP / device locks (masked e-mails). Admin only. */
export const GET = apiHandler(
  async () => {
    const locks = await listActiveLocks();
    return {
      locks,
      pairs: locks.filter((l) => l.kind === 'pair'),
      ipCooldowns: locks.filter((l) => l.kind === 'ip'),
      devices: locks.filter((l) => l.kind === 'device'),
    };
  },
  { auth: 'admin', rateLimit: { key: 'security:read', limit: 60, windowSec: 60 } }
);
