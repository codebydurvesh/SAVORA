import type { ZodIssue } from 'zod';
import { logSecurityEvent } from './audit';

/**
 * Schema violations that are really attack signals. The auth schemas are string-only and strict, so:
 *  - an object/array where a string is expected  -> NoSQL operator injection attempt (`{"$ne":null}`)
 *  - an unknown key such as `role` / `isAdmin`   -> mass assignment attempt
 * They still answer 400, but they are also recorded, so detection works even with the WAF layer in monitor mode.
 */
const SENSITIVE_KEYS = new Set([
  'role',
  'roles',
  'isadmin',
  'admin',
  'tokenversion',
  'security',
  'favorites',
  'refreshtokenhash',
  'permissions',
  'profile',
  '_id',
  'id',
]);

export type SchemaAbuse = { type: 'nosqli'; fields: string[] } | { type: 'mass_assignment'; keys: string[] };

export function classifySchemaAbuse(issues: ZodIssue[]): SchemaAbuse | null {
  const operatorFields = issues
    .filter((i) => i.code === 'invalid_type' && (i.received === 'object' || i.received === 'array'))
    .map((i) => i.path.join('.') || '_');
  if (operatorFields.length) return { type: 'nosqli', fields: operatorFields };

  for (const issue of issues) {
    if (issue.code === 'unrecognized_keys') {
      const keys = issue.keys.filter((k) => SENSITIVE_KEYS.has(k.toLowerCase()));
      if (keys.length) return { type: 'mass_assignment', keys };
    }
  }
  return null;
}

export async function reportSchemaAbuse(
  issues: ZodIssue[],
  ctx: { ip: string; path: string; method?: string; userAgent?: string; requestId?: string }
): Promise<string | null> {
  const abuse = classifySchemaAbuse(issues);
  if (!abuse) return null;
  return logSecurityEvent({
    type: abuse.type,
    severity: 'high',
    ip: ctx.ip,
    path: ctx.path,
    method: ctx.method,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    payload: JSON.stringify(abuse).slice(0, 200),
    blocked: true,
    details: { layer: 'validation', ...abuse },
  });
}
