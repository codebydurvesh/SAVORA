import { ApiError, apiHandler, ok, parseBody } from '@/lib/api';
import { fakePasswordCheck, issueSession, toAuthUser } from '@/lib/auth';
import { registerSchema } from '@/lib/auth/schemas';
import { logSecurityEvent } from '@/lib/security/audit';
import { User } from '@/models/User';

export const runtime = 'nodejs';

// Same message whether the email is taken or anything else goes wrong (no account enumeration).
const GENERIC_FAILURE = 'Unable to create an account with these details.';

export const POST = apiHandler(
  async (req, { ip }) => {
    const { name, email, password } = await parseBody(req, registerSchema);

    const existing = await User.findOne({ email }).setOptions({ sanitizeFilter: true }).select('_id').lean();
    if (existing) {
      await fakePasswordCheck(password); // keep timing similar to a real registration
      await logSecurityEvent({
        type: 'register_duplicate_email',
        severity: 'low',
        ip,
        path: '/api/auth/register',
        userAgent: req.headers.get('user-agent') ?? undefined,
        email,
        blocked: true,
      });
      throw new ApiError(400, GENERIC_FAILURE);
    }

    let user;
    try {
      user = await User.create({ name, email, password });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new ApiError(400, GENERIC_FAILURE);
      throw err;
    }

    const res = ok({ user: toAuthUser(user) }, { status: 201, message: 'User registered successfully' });
    await issueSession(user, res);
    return res;
  },
  { rateLimit: { key: 'auth:register', limit: 5, windowSec: 60 } }
);
