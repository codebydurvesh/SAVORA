import { ApiError } from '@/lib/api/errors';
import { parseObject, type Schema } from '@/lib/api/validation';
import { logSecurityEvent } from './audit';
import { NO_MARKUP_MESSAGE } from './markup';

/**
 * `parseObject` for the text fields of a multipart form, plus detection: when validation fails because a field carried
 * HTML / script content (`@/lib/security/markup`), the attempt is recorded as an `xss` security event (so it shows up in
 * the Security Center like the WAF blocks do) before the usual `400 { success: false, errors }` is raised.
 * Server only (it writes to the event store), so it lives apart from the pure `markup.ts`.
 */
export async function parseFormFields<T>(
  fields: Record<string, unknown>,
  schema: Schema<T>,
  ctx: { ip: string; path: string; userId?: string; userAgent?: string; requestId?: string }
): Promise<T> {
  try {
    return parseObject(fields, schema);
  } catch (err) {
    if (err instanceof ApiError && err.errors) {
      const bad = Object.entries(err.errors)
        .filter(([, messages]) => messages.includes(NO_MARKUP_MESSAGE))
        .map(([field]) => field);
      if (bad.length > 0) {
        const raw = fields[bad[0].split('.')[0]];
        await logSecurityEvent({
          type: 'xss',
          severity: 'high',
          ip: ctx.ip,
          path: ctx.path,
          method: 'POST',
          userId: ctx.userId,
          userAgent: ctx.userAgent,
          requestId: ctx.requestId,
          payload: typeof raw === 'string' ? raw : bad.join(', '),
          ruleIds: ['MARKUP'],
          blocked: true,
          details: { layer: 'validation', source: 'multipart form field', fields: bad },
        });
      }
    }
    throw err;
  }
}
