import type { NextRequest } from 'next/server';
import type { ZodType, ZodTypeDef } from 'zod';
import { ApiError } from '@/lib/api/errors';
import { flattenZodError } from '@/lib/api/validation';
import { readBodyLimited } from '@/lib/security/sanitize';
import { reportSchemaAbuse } from '@/lib/security/schema-telemetry';

/**
 * Reads and validates a JSON body for the auth routes: bounded read (413 beyond `maxBytes`), JSON parse, strict zod
 * schema. Attack-shaped schema violations (objects instead of strings, sensitive unknown keys) are logged as security
 * events before the normal 400 is returned.
 */
export async function parseAuthBody<T>(
  req: NextRequest,
  schema: ZodType<T, ZodTypeDef, unknown>,
  ctx: { ip: string; requestId?: string; maxBytes?: number }
): Promise<T> {
  let raw: unknown;
  try {
    const text = await readBodyLimited(req, ctx.maxBytes ?? 4096);
    raw = JSON.parse(text);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, 'Request body must be valid JSON');
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    await reportSchemaAbuse(result.error.issues, {
      ip: ctx.ip,
      path: new URL(req.url).pathname,
      method: req.method,
      userAgent: req.headers.get('user-agent') ?? undefined,
      requestId: ctx.requestId,
    });
    const errors = flattenZodError(result.error);
    const [field, msgs] = Object.entries(errors)[0] ?? ['_', ['Validation failed']];
    throw new ApiError(400, field === '_' ? msgs[0] : `${field}: ${msgs[0]}`, errors);
  }
  return result.data;
}
