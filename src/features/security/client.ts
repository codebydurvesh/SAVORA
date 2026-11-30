import { apiFetch } from '@/lib/client/api';
import type {
  AiUsageResponse,
  DigestResponse,
  EventsResponse,
  InspectResponse,
  LocksResponse,
  Overview,
  WindowHours,
} from './types';

/** Browser fetchers for the admin-only security APIs (all go through `apiFetch`: cookies + silent refresh). */

export const fetchOverview = (hours: WindowHours) => apiFetch<Overview>('/security/overview', { query: { hours } });

export const fetchEvents = (query: { after?: string; limit?: number; type?: string; severity?: string; blocked?: boolean; ip?: string }) =>
  apiFetch<EventsResponse>('/security/events', { query: { ...query, blocked: query.blocked === undefined ? undefined : String(query.blocked) } });

export const fetchLocks = () => apiFetch<LocksResponse>('/security/lockouts');

export const unlockLock = (id: string) => apiFetch<{ unlocked: boolean }>('/security/lockouts/unlock', { method: 'POST', body: { id } });

export const fetchAiUsage = (hours = 24) => apiFetch<AiUsageResponse>('/security/ai-usage', { query: { hours } });

export const inspectText = (text: string, profile: 'strict' | 'standard') =>
  apiFetch<InspectResponse>('/security/inspect', { method: 'POST', body: { text, profile } });

export const fetchDigest = (hours: WindowHours) => apiFetch<DigestResponse>('/security/digest', { method: 'POST', body: { hours } });
