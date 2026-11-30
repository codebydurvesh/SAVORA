'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { ApiClientError } from '@/lib/client/api';
import { fetchEvents, fetchOverview } from '../client';
import type { EventDTO, WindowHours } from '../types';

const FEED_CAP = 200;

/** Aggregated dashboard numbers: one request every 6 s (its own rate-limit rule), paused while the tab is hidden. */
export function useOverview(hours: WindowHours, paused: boolean) {
  return useSWR(['security-overview', hours], () => fetchOverview(hours), {
    refreshInterval: paused ? 0 : 6000,
    revalidateOnFocus: false,
    keepPreviousData: true,
    shouldRetryOnError: false,
  });
}

export interface LiveFeedState {
  events: EventDTO[];
  loading: boolean;
  error: string | null;
  /** seconds until polling resumes after a 429 */
  backoffSec: number | null;
}

/**
 * Live attack feed: polls `/api/security/events` every 3 s asking only for events newer than the newest one seen
 * (minus 2 s of overlap; rows are de-duplicated by their `eventId`). Pauses while the tab is hidden and backs off
 * after a 429 so an open dashboard can never exhaust its own rate limit.
 */
export function useLiveFeed(paused: boolean, intervalMs = 3000): LiveFeedState {
  const [state, setState] = useState<LiveFeedState>({ events: [], loading: true, error: null, backoffSec: null });
  const newest = useRef<string | null>(null);

  useEffect(() => {
    if (paused) return;
    let cancelled = false;
    let timer: number | undefined;

    const schedule = (ms: number) => {
      if (!cancelled) timer = window.setTimeout(tick, ms);
    };

    async function tick() {
      if (document.visibilityState === 'hidden') return schedule(intervalMs);
      try {
        const after = newest.current ? new Date(Date.parse(newest.current) - 2000).toISOString() : undefined;
        const data = await fetchEvents({ after, limit: after ? 100 : 60 });
        if (cancelled) return;
        if (data.cursor) newest.current = data.cursor;
        setState((prev) => {
          const byId = new Map(prev.events.map((e) => [e.eventId, e]));
          for (const e of data.events) byId.set(e.eventId, e);
          const merged = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, FEED_CAP);
          return { events: merged, loading: false, error: null, backoffSec: null };
        });
        schedule(intervalMs);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiClientError && err.status === 429) {
          const wait = Number(err.errors?._retryAfterSec?.[0]) || 15;
          setState((prev) => ({ ...prev, loading: false, backoffSec: wait }));
          schedule(wait * 1000);
          return;
        }
        setState((prev) => ({ ...prev, loading: false, error: err instanceof Error ? err.message : 'Could not load events' }));
        schedule(intervalMs * 3);
      }
    }

    tick();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [paused, intervalMs]);

  return state;
}
