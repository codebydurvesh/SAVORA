import type { NextRequest } from 'next/server';
import { connectDB } from '@/lib/db/connect';
import { getSessionUser } from '@/lib/auth/session';
import { logSecurityEvent } from '@/lib/security/audit';
import { getClientIp as resolveClientIp } from '@/lib/security/ip';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { shieldGuard } from '@/lib/security/shield';
import { ApiError } from './errors';
import { fail, ok } from './responses';
import { flattenZodError } from './validation';
import type { ApiContext, ApiHandlerOptions, ApiRouteFn } from './types';

/**
 * Client IP for rate limiting and audit. NEVER the first `X-Forwarded-For` hop (the client controls it): see
 * `@/lib/security/ip` (local dev ignores the header, Vercel trusts exactly one proxy hop).
 */
export function getClientIp(req: Pick<NextRequest, 'headers'>): string {
  return resolveClientIp(req.headers);
}

interface ErrorLike {
  name?: string;
  code?: number | string;
  message?: string;
  path?: string;
  errors?: Record<string, { message?: string }>;
  keyValue?: Record<string, unknown>;
}

function withHeaders(res: Response, headers?: Record<string, string>): Response {
  if (headers) for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

/** Map any thrown value to the `{ success: false, message, errors? }` envelope. */
export function errorToResponse(err: unknown, requestId?: string): Response {
  if (err instanceof ApiError) return withHeaders(fail(err.status, err.message, err.errors), err.headers);

  const e = (err ?? {}) as ErrorLike;

  // zod
  if (e.name === 'ZodError' && 'issues' in (err as object)) {
    const errors = flattenZodError(err as Parameters<typeof flattenZodError>[0]);
    return fail(400, 'Validation failed', errors);
  }
  // mongoose validation
  if (e.name === 'ValidationError' && e.errors) {
    const errors: Record<string, string[]> = {};
    for (const [path, val] of Object.entries(e.errors)) {
      (errors[path] ??= []).push(val?.message || 'Invalid value');
    }
    const message = Object.values(errors).flat().join(', ') || 'Validation failed';
    return fail(400, message, errors);
  }
  // mongoose bad ObjectId / cast
  if (e.name === 'CastError') return fail(404, 'Resource not found');
  // duplicate key
  if (e.code === 11000) return fail(409, 'Duplicate field value entered');

  // Never leak internals: log server-side, answer generically with the request id so support can find the log line.
  console.error(`[api] unhandled error${requestId ? ` (request ${requestId})` : ''}:`, err);
  return fail(500, 'Internal server error');
}

/**
 * Wraps a Next.js route handler:
 *  - connects to MongoDB, runs the SAVORA Shield body/query inspection (`shieldGuard`: bounded read, WAF, pollution guard)
 *  - resolves the session (when auth != 'none') and enforces auth / role
 *  - runs the (SEC-owned) rate limiter; denial -> 429 + `Retry-After` + `errors._retryAfterSec`
 *  - non-Response return values are wrapped as `{ success: true, data }`; a returned Response is passed
 *    through AS-IS (never read or buffered, so streaming responses work)
 *  - thrown ApiError / ZodError / Mongoose errors are mapped to the failure envelope; anything else is a generic 500
 */
export function apiHandler<P = Record<string, string>>(fn: ApiRouteFn<P>, opts: ApiHandlerOptions = {}) {
  const auth = opts.auth ?? 'none';

  return async function handler(req: NextRequest, routeCtx: { params: Promise<P> }): Promise<Response> {
    const requestId = crypto.randomUUID();
    try {
      await connectDB();

      const ip = getClientIp(req);
      await shieldGuard(req, { ip, requestId, profile: opts.shield ?? 'standard', maxBodyBytes: opts.maxBodyBytes });

      let user: ApiContext<P>['user'] = null;

      if (auth !== 'none') {
        user = await getSessionUser(req);
        if ((auth === 'required' || auth === 'admin') && !user) {
          throw new ApiError(401, 'Authentication required');
        }
        if (auth === 'admin' && user?.role !== 'admin') {
          throw new ApiError(403, 'Admin access required');
        }
      }

      if (opts.rateLimit) {
        const rl = await checkRateLimit(opts.rateLimit, { ip, userId: user?.id });
        if (!rl.allowed) {
          const retry = rl.retryAfterSec ?? 1;
          void logSecurityEvent({
            type: 'rate_limited',
            severity: 'low',
            ip,
            path: new URL(req.url).pathname,
            method: req.method,
            userId: user?.id,
            blocked: true,
            requestId,
            details: { rule: opts.rateLimit.key, retryAfterSec: retry },
          });
          const res = fail(429, 'Too many requests. Please try again later.', { _retryAfterSec: [String(retry)] });
          res.headers.set('Retry-After', String(retry));
          return res;
        }
      }

      const params = (routeCtx?.params ? await routeCtx.params : {}) as P;
      const result = await fn(req, { params, user, ip, requestId });

      const res = result instanceof Response ? result : ok(result);
      try {
        res.headers.set('x-request-id', requestId);
      } catch {
        // immutable headers (e.g. a Response from fetch) - not important
      }
      return res;
    } catch (err) {
      const res = errorToResponse(err, requestId);
      try {
        res.headers.set('x-request-id', requestId);
      } catch {
        /* ignore */
      }
      return res;
    }
  };
}
