import { ApiError, apiHandler, ok } from '@/lib/api';
import { fakePasswordCheck, issueSession, toAuthUser } from '@/lib/auth';
import { parseAuthBody } from '@/lib/auth/parse';
import { registerSchema } from '@/lib/auth/schemas';
import { DEVICE_COOKIE } from '@/lib/security/device';
import { logSecurityEvent } from '@/lib/security/audit';
import { consume } from '@/lib/security/rate-limit';
import { User } from '@/models/User';

export const runtime = 'nodejs';

// Same message whether the email is taken, the form was filled by a bot, or anything else goes wrong.
const GENERIC_FAILURE = 'Unable to create an account with these details.';

function registerLimitPerHour(): number {
  const n = Number(process.env.AUTH_REGISTER_LIMIT_PER_HOUR);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function tooMany(retryAfterSec: number): ApiError {
  return new ApiError(429, `Too many sign-up attempts. Try again in ${retryAfterSec}s.`, { _retryAfterSec: [String(retryAfterSec)] }, { 'Retry-After': String(retryAfterSec) });
}

/**
 * Order matters: shield (WAF + size, strict profile) -> strict zod schema -> honeypot -> rate limit -> database.
 * Validation failures and honeypot hits never reach the limiter or bcrypt, so bots cannot burn real users' budget.
 */
export const POST = apiHandler(
  async (req, { ip, requestId }) => {
    const { name, email, password, website } = await parseAuthBody(req, registerSchema, { ip, requestId });
    const userAgent = req.headers.get('user-agent') ?? undefined;
    const path = '/api/auth/register';

    if (website && website.trim() !== '') {
      await logSecurityEvent({ type: 'honeypot', severity: 'low', ip, path, method: 'POST', userAgent, email, blocked: true, requestId });
      throw new ApiError(400, GENERIC_FAILURE);
    }

    const [byIp, byEmail] = await Promise.all([
      consume({ rule: 'auth:register:ip', subject: ip, limit: registerLimitPerHour(), windowSec: 3600, failClosed: true }),
      consume({ rule: 'auth:register:email', subject: `${ip}|${email}`, limit: 5, windowSec: 3600, failClosed: true }),
    ]);
    if (!byIp.allowed || !byEmail.allowed) {
      const retry = Math.max(byIp.retryAfterSec ?? 0, byEmail.retryAfterSec ?? 0, 1);
      await logSecurityEvent({ type: 'rate_limited', severity: 'low', ip, path, method: 'POST', userAgent, blocked: true, requestId, details: { rule: 'auth:register' } });
      throw tooMany(retry);
    }

    const existing = await User.findOne({ email: { $eq: email } }).setOptions({ sanitizeFilter: true }).select('_id').lean();
    if (existing) {
      await fakePasswordCheck(password); // keep timing similar to a real registration
      await logSecurityEvent({
        type: 'register_duplicate_email',
        severity: 'low',
        ip,
        path,
        method: 'POST',
        userAgent,
        email,
        blocked: true,
        requestId,
      });
      throw new ApiError(400, GENERIC_FAILURE);
    }

    let user;
    try {
      // explicit whitelist: nothing from the request body (role, tokenVersion, ...) can reach the document
      user = await User.create({ name, email, password });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new ApiError(400, GENERIC_FAILURE);
      throw err;
    }

    const res = ok({ user: toAuthUser(user) }, { status: 201, message: 'User registered successfully' });
    await issueSession(user, res, { ip, userAgent, deviceToken: req.cookies.get(DEVICE_COOKIE)?.value });
    return res;
  },
  { shield: 'strict', maxBodyBytes: 4096 }
);
