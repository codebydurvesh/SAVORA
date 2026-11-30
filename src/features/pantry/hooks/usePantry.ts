'use client';

import useSWR, { mutate as globalMutate } from 'swr';
import { pantryApi } from '../client';

const KEY = 'pantry';

/** Re-fetch everything that depends on the pantry contents (list, Use It Up, insights, recipe slots). */
export function refreshPantry(): Promise<unknown> {
  // one argument = revalidate every matching key WITHOUT clearing cached data (no loading flash)
  return globalMutate((key) => Array.isArray(key) && key[0] === KEY);
}

const opts = { revalidateOnFocus: false, keepPreviousData: true, shouldRetryOnError: false } as const;

/** Active stock, soonest expiry first. Pass `enabled=false` to skip (e.g. while logged out). */
export function usePantryItems(enabled = true) {
  return useSWR(enabled ? [KEY, 'list'] : null, () => pantryApi.list('active'), opts);
}

export function useUseItUp(params: { maxMissing: number; respectProfile: boolean }, enabled = true) {
  return useSWR(enabled ? [KEY, 'use-it-up', params.maxMissing, params.respectProfile] : null, () => pantryApi.useItUp({ limit: 12, ...params }), opts);
}

export function useAnalytics(weeks: number, enabled = true) {
  return useSWR(enabled ? [KEY, 'analytics', weeks] : null, () => pantryApi.analytics(weeks), opts);
}

/** The recipe-detail slot: SWR key is null for guests, so no request (and no 401/refresh) happens. */
export function usePantryMatch(recipeId: string | undefined, enabled: boolean) {
  return useSWR(enabled && recipeId ? [KEY, 'match', recipeId] : null, () => pantryApi.match(recipeId!), opts);
}
