'use client';

import useSWR, { useSWRConfig } from 'swr';
import { useCallback } from 'react';
import { planApi } from '../client';
import { DAY_MS_CLIENT } from '../lib/format';

export const LIST_KEY = '/meal-plans?list';
export const planKey = (id: string) => `/meal-plans/${id}`;

/** All of the user's plans (summaries). Pass `enabled=false` to skip fetching (guests). */
export function usePlanList(enabled: boolean) {
  return useSWR(enabled ? LIST_KEY : null, () => planApi.list(undefined, 40), { revalidateOnFocus: false });
}

export function usePlan(id: string | null) {
  return useSWR(id ? planKey(id) : null, () => planApi.get(id as string), { revalidateOnFocus: false });
}

/** Revalidates the list + one plan after a mutation. */
export function useRefreshPlans() {
  const { mutate } = useSWRConfig();
  return useCallback(
    async (id?: string) => {
      await mutate(LIST_KEY);
      if (id) await mutate(planKey(id));
    },
    [mutate]
  );
}

/** Index (0-6) of the local calendar day inside the plan's week, or -1. Pure string comparison, no timezone maths. */
export function todayIndexOf(weekStartIso: string, localToday: string): number {
  const a = Date.parse(`${weekStartIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${localToday}T00:00:00Z`);
  const d = Math.round((b - a) / DAY_MS_CLIENT);
  return d >= 0 && d <= 6 ? d : -1;
}
