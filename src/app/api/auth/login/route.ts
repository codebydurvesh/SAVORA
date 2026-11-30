import { ApiError, apiHandler, ok, parseBody } from '@/lib/api';
import { fakePasswordCheck, issueSession, toAuthUser, verifyPassword } from '@/lib/auth';
import { loginSchema } from '@/lib/auth/schemas';
import { logSecurityEvent } from '@/lib/security/audit';
import { User } from '@/models/User';

export const runtime = 'nodejs';

// Same message and status for "no such user" and "wrong password".
const INVALID_CREDENTIALS = 'Invalid email or password';

export const POST = apiHandler(
  async (req, { ip }) => {
    const { email, password } = await parseBody(req, loginSchema);

    const user = await User.findOne({ email }).setOptions({ sanitizeFilter: true }).select('+password');

    const failEvent = (reason: string) =>
      logSecurityEvent({
        type: 'login_failed',
        severity: 'low',
        ip,
        path: '/api/auth/login',
        userAgent: req.headers.get('user-agent') ?? undefined,
        email,
        blocked: false,
        details: { reason },
      });

    if (!user) {
      await fakePasswordCheck(password);
      await failEvent('unknown_user');
      throw new ApiError(401, INVALID_CREDENTIALS);
    }

    const match = await verifyPassword(password, user.password);
    if (!match) {
      // Only tracked here - lockout / throttling is enforced by the security layer (SEC).
      await User.updateOne({ _id: user._id }, { $inc: { 'security.failedLoginAttempts': 1 } });
      await failEvent('bad_password');
      throw new ApiError(401, INVALID_CREDENTIALS);
    }

    await User.updateOne(
      { _id: user._id },
      { $set: { 'security.failedLoginAttempts': 0, 'security.lastLoginAt': new Date(), 'security.lastLoginIp': ip } }
    );

    const res = ok({ user: toAuthUser(user) }, { message: 'Login successful' });
    await issueSession(user, res);
    return res;
  },
  { rateLimit: { key: 'auth:login', limit: 10, windowSec: 60 } }
);
