'use client';

import useSWR from 'swr';
import { getRecipeSwaps } from '../client';
import type { RecipeSwapsResponse } from '../types';

/**
 * Batch swaps for every ingredient of a recipe. NOTHING is fetched on mount: all row slots share one SWR key, the first
 * popover that opens calls `load()` (one request for the whole recipe), and every row then sees the cached result
 * (so rows without known substitutes can grey out their icon).
 */
export function useRecipeSwaps(recipeId: string) {
  const { data, error, isValidating, mutate } = useSWR<RecipeSwapsResponse>(
    ['substitutions-recipe', recipeId],
    () => getRecipeSwaps(recipeId),
    { revalidateOnMount: false, revalidateIfStale: false, revalidateOnFocus: false, revalidateOnReconnect: false, dedupingInterval: 60_000 }
  );
  const load = () => {
    if (!data && !isValidating) void mutate();
  };
  return { data, error: error as Error | undefined, loading: isValidating && !data, load, reload: () => mutate() };
}
