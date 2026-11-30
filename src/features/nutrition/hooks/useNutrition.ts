'use client';

import useSWR, { useSWRConfig } from 'swr';
import { useCallback } from 'react';
import { nutritionApi } from '../client';

const KEY = 'nutrition';
const opts = { revalidateOnFocus: false, shouldRetryOnError: false } as const;

/** One day of the food log (null key while `enabled` is false, e.g. for guests). */
export function useDayLog(date: string | null, enabled: boolean) {
  return useSWR(enabled && date ? [KEY, 'day', date] : null, () => nutritionApi.getDay(date as string), opts);
}

export function useRangeLog(days: 7 | 30 | 90, end: string | null, enabled: boolean) {
  return useSWR(enabled && end ? [KEY, 'range', days, end] : null, () => nutritionApi.getRange(days, end as string), opts);
}

export function useTargets(enabled: boolean) {
  return useSWR(enabled ? [KEY, 'targets'] : null, () => nutritionApi.getTargets(), opts);
}

/** The coach is only requested when `enabled` (Log tab open, >= 3 logged days) to protect the AI quota. */
export function useCoach(end: string | null, enabled: boolean) {
  return useSWR(enabled && end ? [KEY, 'coach', end] : null, () => nutritionApi.getCoach(end as string), opts);
}

export function useRecipeAnalysis(recipeId: string | null) {
  return useSWR(recipeId ? [KEY, 'recipe', recipeId] : null, () => nutritionApi.recipe(recipeId as string), opts);
}

/** Revalidate every cached day / range / targets view after the log or the targets change. */
export function useInvalidateNutrition() {
  const { mutate } = useSWRConfig();
  return useCallback(
    () => mutate((key) => Array.isArray(key) && key[0] === KEY && key[1] !== 'recipe' && key[1] !== 'coach'),
    [mutate]
  );
}
