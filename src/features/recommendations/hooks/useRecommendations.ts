'use client';

import useSWR from 'swr';
import { useAuth } from '@/contexts/AuthContext';
import { getForYou, getSimilar, getTaste } from '../client';
import type { RecMode } from '../types';

const SWR_OPTS = { revalidateOnFocus: false, dedupingInterval: 30_000, shouldRetryOnError: false } as const;

/**
 * For-you feed. Waits for the session check so the first request is never sent as "anonymous" by mistake;
 * `enabled: false` (e.g. an auth-only tab for a guest) never fetches.
 */
export function useForYou(opts: { mode: RecMode; limit?: number; enabled?: boolean }) {
  const { user, loading } = useAuth();
  const limit = opts.limit ?? 12;
  const key = opts.enabled === false || loading ? null : (['rec:for-you', opts.mode, limit, user?._id ?? 'anon'] as const);
  return useSWR(key, () => getForYou({ mode: opts.mode, limit }), SWR_OPTS);
}

export function useSimilar(recipeId: string, limit = 6) {
  const { user, loading } = useAuth();
  const key = loading || !recipeId ? null : (['rec:similar', recipeId, limit, user?._id ?? 'anon'] as const);
  return useSWR(key, () => getSimilar(recipeId, limit), SWR_OPTS);
}

export function useTaste(enabled = true) {
  const { user, loading } = useAuth();
  const key = !enabled || loading || !user ? null : (['rec:taste', user._id] as const);
  return useSWR(key, () => getTaste(), SWR_OPTS);
}
