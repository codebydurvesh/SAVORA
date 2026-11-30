import { createHash } from 'node:crypto';
import { connectDB } from '@/lib/db/connect';
import { SECURITY_SEVERITIES, SecurityEvent, type SecuritySeverity } from '@/models/SecurityEvent';
import { newEventId } from './ids';
import { owaspFor } from './owasp';
import { consume } from './rate-limit';
import { maskEmail, stripControl, truncate } from './sanitize';

export { newEventId } from './ids';

export interface SecurityEventInput {
  type: string;
  severity: SecuritySeverity;
  ip: string;
  path: string;
  method?: string;
  userAgent?: string;
  email?: string;
  userId?: string;
  payload?: string;
  blocked: boolean;
  details?: Record<string, unknown>;
  ruleIds?: string[];
  score?: number;
  requestId?: string;
  /** pre-generated reference (the middleware shows it to the client before the event is stored) */
  eventId?: string;
  seed?: boolean;
}

/** Full-detail events per IP per minute; beyond that only 1 in 10 is stored (`details.sampled`). Stops event-store flooding. */
const EVENT_FLOOD_LIMIT = 200;
let floodTick = 0;

function safeDetails(details: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!details) return undefined;
  try {
    const json = JSON.stringify(details);
    if (json.length <= 2048) return JSON.parse(json) as Record<string, unknown>;
    return { truncated: true, preview: json.slice(0, 400) };
  } catch {
    return { unserialisable: true };
  }
}

/**
 * Persists a security event. Never throws. Returns the public reference id (`EVT-XXXXXXXX`) and whether it was stored.
 * Emails are masked + hashed; payloads are stripped of control characters and capped; nothing secret is ever stored.
 */
export async function recordSecurityEvent(evt: SecurityEventInput): Promise<{ id: string; stored: boolean }> {
  let id = evt.eventId ?? newEventId();
  try {
    await connectDB();

    let sampled = false;
    if (!evt.seed) {
      const rl = await consume({ rule: 'evtlog', subject: evt.ip, limit: EVENT_FLOOD_LIMIT, windowSec: 60 });
      if (!rl.allowed) {
        sampled = true;
        if (floodTick++ % 10 !== 0) return { id, stored: false };
      }
    }

    const email = evt.email?.trim().toLowerCase();
    const doc = {
      type: evt.type,
      severity: SECURITY_SEVERITIES.includes(evt.severity) ? evt.severity : 'low',
      owasp: owaspFor(evt.type),
      blocked: evt.blocked,
      ip: truncate(evt.ip || 'unknown', 64),
      path: truncate(stripControl(evt.path || '/'), 300),
      method: evt.method?.toUpperCase().slice(0, 10),
      userAgent: evt.userAgent ? truncate(stripControl(evt.userAgent), 200) : undefined,
      emailMasked: email ? maskEmail(email) : undefined,
      emailHash: email ? createHash('sha256').update(email).digest('hex').slice(0, 16) : undefined,
      userId: evt.userId,
      payload: evt.payload ? truncate(stripControl(evt.payload), 300) : undefined,
      ruleIds: evt.ruleIds ?? [],
      score: evt.score,
      requestId: evt.requestId,
      details: safeDetails(sampled ? { ...(evt.details ?? {}), sampled: true } : evt.details),
      seed: evt.seed,
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await SecurityEvent.create({ ...doc, eventId: id });
        return { id, stored: true };
      } catch (err) {
        if ((err as { code?: number }).code === 11000 && !evt.eventId && attempt === 0) {
          id = newEventId(); // 40-bit collision: pick another
          continue;
        }
        throw err;
      }
    }
    return { id, stored: false };
  } catch (err) {
    console.error(`[audit] could not store security event (${evt.type}): ${(err as Error).message}`);
    return { id, stored: false };
  }
}

/**
 * Called by auth routes, the shield and every AI feature. Signature is fixed (ARCHITECTURE section 6; the input type is a superset).
 * Returns the `EVT-` reference id when the event was stored, `null` otherwise.
 */
export async function logSecurityEvent(evt: SecurityEventInput): Promise<string | null> {
  const { id, stored } = await recordSecurityEvent(evt);
  return stored ? id : null;
}
