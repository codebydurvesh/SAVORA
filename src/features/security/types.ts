/** Client-side view of the `/api/security/**` payloads (types only: no server code is bundled). */
import type { LockDTO } from '@/lib/security/lockout';
import type { Digest } from '@/lib/security/digest';
import type { EventDTO, Overview } from '@/lib/security/stats';

export type { EventDTO, Overview, LockDTO, Digest };

export type WindowHours = 1 | 6 | 24 | 168;
export const WINDOW_OPTIONS: { value: WindowHours; label: string }[] = [
  { value: 1, label: 'Last hour' },
  { value: 6, label: 'Last 6 hours' },
  { value: 24, label: 'Last 24 hours' },
  { value: 168, label: 'Last 7 days' },
];

export interface EventsResponse {
  events: EventDTO[];
  cursor: string | null;
}

export interface LocksResponse {
  locks: LockDTO[];
  pairs: LockDTO[];
  ipCooldowns: LockDTO[];
  devices: LockDTO[];
}

export interface AiUsageResponse {
  configured: boolean;
  sinceDays: number;
  totals: { calls: number; okCalls: number; errorCalls: number; cachedCalls: number; promptTokens: number; completionTokens: number; tokens: number; avgLatencyMs: number; cacheHitRate: number };
  byFeature: { feature: string; calls: number; errorCalls: number; cachedCalls: number; promptTokens: number; completionTokens: number; avgLatencyMs: number; cacheHitRate: number }[];
  byModel: { model: string; calls: number; errorCalls: number; avgLatencyMs: number }[];
  cacheHitRate: number;
  errorRate: number;
  avgLatencyMs: number;
}

export interface InspectResponse {
  score: number;
  threshold: number;
  blocked: boolean;
  category: string | null;
  matches: { id: string; category: string; weight: number; ctx: string; desc: string; owasp: string }[];
}

export interface DigestResponse extends Digest {
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean };
}

export type Severity = EventDTO['severity'];

/** savora-palette chip classes per severity (text labels carry the meaning, colour is secondary). */
export const SEVERITY_STYLES: Record<Severity, string> = {
  low: 'bg-savora-beige-100 text-savora-brown-600',
  medium: 'bg-amber-50 text-amber-700',
  high: 'bg-orange-100 text-orange-800',
  critical: 'bg-red-100 text-red-700',
};
