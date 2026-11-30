import type { NextRequest } from 'next/server';
import { connectDB } from '@/lib/db/connect';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { ApiError } from './errors';
import { fail, ok } from './responses';
import { flattenZodError } from './validation';
import type { ApiContext, ApiHandlerOptions, ApiRouteFn } from './types';

/** Best-effort client IP (works behind Vercel / proxies). */
export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip')?.trim() || '127.0.0.1';
}

interface ErrorLike {
  name?: string;
  code?: number | string;
  message?: string;
  path?: string;
  errors?: Record<string, { message?: string }>;
  keyValue?: Record<string, unknown>;
}

/** Map any thrown value to the `{ success: false, message, errors? }` envelope. */
export function errorToResponse(err: unknown, requestId?: string): Response {
  if (err instanceof ApiError) return fail(err.status, err.message, err.errors);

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

  console.error(`[api] unhandled error${requestId ? ` (request ${requestId})` : ''}:`, err);
  return fail(500, 'Internal server error');
}

/**
 * Wraps a Next.js route handler:
 *  - connects to MongoDB, resolves the session (when auth != 'none') and enforces auth / role
 *  - runs the (SEC-owned) rate limiter
 *  - non-Response return values are wrapped as `{ success: true, data }`; a returned Response is passed
 *    through AS-IS (never read or buffered, so streaming responses work)
 *  - thrown ApiError / ZodError / Mongoose errors are mapped to the failure envelope
 */
export function apiHandler<P = Record<string, string>>(fn: ApiRouteFn<P>, opts: ApiHandlerOptions = {}) {
  const auth = opts.auth ?? 'none';

  return async function handler(req: NextRequest, routeCtx: { params: Promise<P> }): Promise<Response> {
    const requestId = crypto.randomUUID();
    try {
      await connectDB();

      const ip = getClientIp(req);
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
          const res = fail(429, 'Too many requests. Please try again later.');
          if (rl.retryAfterSec) res.headers.set('Retry-After', String(rl.retryAfterSec));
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
