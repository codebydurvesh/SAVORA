import type { FilterQuery } from 'mongoose';
import { SecurityEvent, type ISecurityEvent } from '@/models/SecurityEvent';
import { cspMode } from './headers';
import { countActiveLocks } from './lockout';
import { OWASP_LABELS, labelFor } from './owasp';
import { shieldMode } from './shield';
import { WAF_RULES } from './waf';

/** Dashboard windows (hours) and the timeline bin width used for each. */
export const WINDOWS_HOURS = [1, 6, 24, 168] as const;
export type WindowHours = (typeof WINDOWS_HOURS)[number];
const BIN_MINUTES: Record<WindowHours, number> = { 1: 5, 6: 15, 24: 60, 168: 360 };

export interface EventDTO {
  _id: string;
  eventId: string;
  type: string;
  label: string;
  severity: ISecurityEvent['severity'];
  owasp: string;
  blocked: boolean;
  ip: string;
  path: string;
  method?: string;
  userAgent?: string;
  emailMasked?: string;
  payload?: string;
  ruleIds: string[];
  score?: number;
  details?: Record<string, unknown>;
  seed?: boolean;
  createdAt: string;
}

type EventLike = Pick<
  ISecurityEvent,
  'eventId' | 'type' | 'severity' | 'owasp' | 'blocked' | 'ip' | 'path' | 'method' | 'userAgent' | 'emailMasked' | 'payload' | 'ruleIds' | 'score' | 'details' | 'seed' | 'createdAt'
> & { _id: unknown };

export function toEventDTO(d: EventLike): EventDTO {
  return {
    _id: String(d._id),
    eventId: d.eventId,
    type: d.type,
    label: labelFor(d.type),
    severity: d.severity,
    owasp: d.owasp,
    blocked: d.blocked,
    ip: d.ip,
    path: d.path,
    method: d.method,
    userAgent: d.userAgent,
    emailMasked: d.emailMasked,
    payload: d.payload,
    ruleIds: d.ruleIds ?? [],
    score: d.score,
    details: d.details,
    seed: d.seed,
    createdAt: new Date(d.createdAt).toISOString(),
  };
}

export interface EventQuery {
  /** ISO timestamp: only events at or after it (the client passes "newest seen - 2 s" and de-duplicates by eventId) */
  after?: string;
  limit?: number;
  type?: string;
  severity?: string;
  blocked?: boolean;
  ip?: string;
  ref?: string;
  refs?: string[];
}

export async function listEvents(q: EventQuery): Promise<{ events: EventDTO[]; cursor: string | null }> {
  const filter: FilterQuery<ISecurityEvent> = {};
  if (q.refs?.length) filter.eventId = { $in: q.refs };
  else if (q.ref) filter.eventId = q.ref;
  if (q.after) filter.createdAt = { $gte: new Date(q.after) };
  if (q.type) filter.type = q.type;
  if (q.severity) filter.severity = q.severity;
  if (typeof q.blocked === 'boolean') filter.blocked = q.blocked;
  if (q.ip) filter.ip = q.ip;

  const limit = Math.min(Math.max(q.limit ?? 50, 1), 100);
  const docs = await SecurityEvent.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  const events = docs.map(toEventDTO);
  return { events, cursor: events[0]?.createdAt ?? q.after ?? null };
}

export interface Overview {
  window: { hours: number; since: string; binMs: number };
  totals: { events: number; blocked: number; critical: number; uniqueIps: number; blockRate: number };
  byType: { type: string; label: string; owasp: string; count: number; blocked: number }[];
  bySeverity: { severity: string; count: number }[];
  byOwasp: { id: string; label: string; count: number }[];
  timeline: { t: string; blocked: number; allowed: number }[];
  topIps: { ip: string; count: number; types: string[]; lastSeen: string }[];
  activeLockouts: number;
  shield: { wafRules: number; mode: string; cspMode: string };
}

/** One `$facet` round trip over the `createdAt` index: O(events in the window). */
export async function getOverview(hours: WindowHours, now = Date.now()): Promise<Overview> {
  const binMs = BIN_MINUTES[hours] * 60_000;
  const since = new Date(now - hours * 3_600_000);
  const sumIf = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });
  const binStart = { $subtract: [{ $toLong: '$createdAt' }, { $mod: [{ $toLong: '$createdAt' }, binMs] }] };

  const [facets] = await SecurityEvent.aggregate<{
    totals: { events: number; blocked: number; critical: number }[];
    uniqueIps: { n: number }[];
    byType: { _id: string; count: number; blocked: number; owasp: string }[];
    bySeverity: { _id: string; count: number }[];
    byOwasp: { _id: string; count: number }[];
    timeline: { _id: number; blocked: number; allowed: number }[];
    topIps: { _id: string; count: number; types: string[]; lastSeen: Date }[];
  }>([
    { $match: { createdAt: { $gte: since } } },
    {
      $facet: {
        totals: [{ $group: { _id: null, events: { $sum: 1 }, blocked: sumIf('$blocked'), critical: sumIf({ $eq: ['$severity', 'critical'] }) } }],
        uniqueIps: [{ $group: { _id: '$ip' } }, { $count: 'n' }],
        byType: [
          { $group: { _id: '$type', count: { $sum: 1 }, blocked: sumIf('$blocked'), owasp: { $first: '$owasp' } } },
          { $sort: { count: -1 } },
          { $limit: 14 },
        ],
        bySeverity: [{ $group: { _id: '$severity', count: { $sum: 1 } } }],
        byOwasp: [{ $group: { _id: '$owasp', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        timeline: [{ $group: { _id: binStart, blocked: sumIf('$blocked'), allowed: sumIf({ $not: ['$blocked'] }) } }, { $sort: { _id: 1 } }],
        topIps: [
          { $group: { _id: '$ip', count: { $sum: 1 }, types: { $addToSet: '$type' }, lastSeen: { $max: '$createdAt' } } },
          { $sort: { count: -1 } },
          { $limit: 8 },
        ],
      },
    },
  ]);

  const totals = facets?.totals[0] ?? { events: 0, blocked: 0, critical: 0 };

  // dense timeline: every bin of the window, zero-filled
  const byBin = new Map((facets?.timeline ?? []).map((b) => [Number(b._id), b]));
  const first = Math.floor(since.getTime() / binMs) * binMs;
  const timeline: Overview['timeline'] = [];
  for (let t = first; t <= now; t += binMs) {
    const b = byBin.get(t);
    timeline.push({ t: new Date(t).toISOString(), blocked: b?.blocked ?? 0, allowed: b?.allowed ?? 0 });
  }

  return {
    window: { hours, since: since.toISOString(), binMs },
    totals: {
      events: totals.events,
      blocked: totals.blocked,
      critical: totals.critical,
      uniqueIps: facets?.uniqueIps[0]?.n ?? 0,
      blockRate: totals.events ? Math.round((totals.blocked / totals.events) * 1000) / 1000 : 0,
    },
    byType: (facets?.byType ?? []).map((b) => ({ type: b._id, label: labelFor(b._id), owasp: b.owasp, count: b.count, blocked: b.blocked })),
    bySeverity: (facets?.bySeverity ?? []).map((b) => ({ severity: b._id, count: b.count })),
    byOwasp: (facets?.byOwasp ?? []).map((b) => ({ id: b._id, label: OWASP_LABELS[b._id] ?? b._id, count: b.count })),
    timeline,
    topIps: (facets?.topIps ?? []).map((b) => ({ ip: b._id, count: b.count, types: b.types.slice(0, 6), lastSeen: new Date(b.lastSeen).toISOString() })),
    activeLockouts: await countActiveLocks(now),
    shield: { wafRules: WAF_RULES.length, mode: shieldMode(), cspMode: cspMode() },
  };
}
