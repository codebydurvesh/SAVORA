import { ApiError, apiHandler, ok } from '@/lib/api';
import { BLOCKED_MESSAGE, fakePasswordCheck, issueSession, toAuthUser, verifyPassword } from '@/lib/auth';
import { parseAuthBody } from '@/lib/auth/parse';
import { loginSchema } from '@/lib/auth/schemas';
import { logSecurityEvent } from '@/lib/security/audit';
import { DEVICE_COOKIE, findTrustedDevice } from '@/lib/security/device';
import { checkLoginAllowed, recordLoginFailure, recordLoginSuccess } from '@/lib/security/lockout';
import { consume } from '@/lib/security/rate-limit';
import { User } from '@/models/User';

export const runtime = 'nodejs';

// One message and one status for "no such user", "wrong password", honeypot hits: nothing to enumerate.
const INVALID_CREDENTIALS = 'Invalid email or password';
const PATH = '/api/auth/login';

function tooMany(retryAfterSec: number): ApiError {
  return new ApiError(
    429,
    `Too many sign-in attempts. Try again in ${retryAfterSec}s.`,
    { _retryAfterSec: [String(retryAfterSec)] },
    { 'Retry-After': String(retryAfterSec) }
  );
}

/**
 * Login pipeline (every step is O(1) database work):
 *  1. shield (strict WAF) + strict string-only zod schema            -> NoSQL / SQL / XSS payloads never reach a query
 *  2. honeypot                                                       -> behaves exactly like a failed login
 *  3. per-IP flood limit (100/min)
 *  4. smart lockout check: (IP, account) pair, IP stuffing budget, trusted-device exemption
 *  5. exactly ONE bcrypt compare, against a dummy hash when the account does not exist (constant-time, no enumeration)
 *  6. failure -> record + progressive lock; success -> clear THIS pair only, new refresh family, trusted device cookie
 *  7. an account blocked by an administrator is refused with 403 only AFTER the password matched, so the blocked state
 *     is never an enumeration oracle (a wrong password still gets the generic 401), and it creates no session
 */
export const POST = apiHandler(
  async (req, { ip, requestId }) => {
    const { email, password, website } = await parseAuthBody(req, loginSchema, { ip, requestId });
    const userAgent = req.headers.get('user-agent') ?? undefined;
    const base = { ip, path: PATH, method: 'POST', userAgent, requestId } as const;

    if (website && website.trim() !== '') {
      await logSecurityEvent({ ...base, type: 'honeypot', severity: 'low', email, blocked: true });
      await fakePasswordCheck(password);
      throw new ApiError(401, INVALID_CREDENTIALS);
    }

    const flood = await consume({ rule: 'auth:login:ip', subject: ip, limit: 100, windowSec: 60, failClosed: true });
    if (!flood.allowed) {
      await logSecurityEvent({ ...base, type: 'rate_limited', severity: 'low', blocked: true, details: { rule: 'auth:login:ip' } });
      throw tooMany(flood.retryAfterSec ?? 1);
    }

    const deviceToken = req.cookies.get(DEVICE_COOKIE)?.value;
    const [user, device] = await Promise.all([
      // `$eq` + sanitizeFilter: even a value that slipped past validation could never act as an operator
      User.findOne({ email: { $eq: email } }).setOptions({ sanitizeFilter: true }).select('+password'),
      findTrustedDevice(deviceToken),
    ]);
    const familiar = !!(device && user && device.userId === String(user._id));
    const lockCtx = { ip, email, familiarDeviceHash: familiar ? device!.tokenHash : null };

    const lock = await checkLoginAllowed(lockCtx);
    if (lock.blocked) throw tooMany(lock.retryAfterSec);

    let match = false;
    if (user) {
      match = await verifyPassword(password, user.password);
    } else {
      await fakePasswordCheck(password);
    }

    if (!user || !match) {
      const outcome = await recordLoginFailure(lockCtx);
      if (user) await User.updateOne({ _id: user._id }, { $inc: { 'security.failedLoginAttempts': 1 } });

      await logSecurityEvent({ ...base, type: 'login_failed', severity: 'low', email, blocked: false, details: { familiarDevice: familiar } });
      if (outcome.lockedNow) {
        await logSecurityEvent({
          ...base,
          type: 'brute_force',
          severity: 'high',
          email,
          blocked: true,
          details: { scope: familiar ? 'device' : 'pair', lockSec: outcome.lockSec },
        });
      }
      if (outcome.ipCooldownNow) {
        await logSecurityEvent({ ...base, type: 'credential_stuffing', severity: 'high', blocked: true, details: { cooldownSec: 120 } });
      }
      if (outcome.distributed) {
        await logSecurityEvent({ ...base, type: 'distributed_attack', severity: 'high', email, blocked: false });
      }
      throw new ApiError(401, INVALID_CREDENTIALS);
    }

    if (user.blocked === true) {
      await logSecurityEvent({ ...base, type: 'login_failed', severity: 'low', email, userId: String(user._id), blocked: false, details: { reason: 'account_blocked' } });
      throw new ApiError(403, BLOCKED_MESSAGE);
    }

    await recordLoginSuccess(lockCtx);
    const previousLogin = user.security?.lastLoginAt;
    await User.updateOne(
      { _id: user._id },
      { $set: { 'security.failedLoginAttempts': 0, 'security.lastLoginAt': new Date(), 'security.lastLoginIp': ip } }
    );

    const res = ok({ user: toAuthUser(user) }, { message: 'Login successful' });
    await issueSession(user, res, { ip, userAgent, deviceToken });
    if (!familiar && previousLogin) {
      await logSecurityEvent({ ...base, type: 'login_new_device', severity: 'low', email, userId: String(user._id), blocked: false });
    }
    return res;
  },
  { shield: 'strict', maxBodyBytes: 4096 }
);
