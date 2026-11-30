'use client';

import useSWR from 'swr';
import { useAuth } from '@/contexts/AuthContext';
import { checkRecipe } from '../client';
import type { SafetyReport } from '../types';

/**
 * Personal safety report for one recipe. Guests get a `null` SWR key (no request): the slot renders them from the
 * recipe's stored tags instead (ARCHITECTURE C35: recipe pages must not fan out requests for anonymous visitors).
 */
export function useRecipeSafety(recipeId: string | undefined) {
  const { user, loading } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<SafetyReport>(recipeId && user ? ['dietary-check', recipeId, user._id, JSON.stringify(user.profile)] : null, () => checkRecipe(recipeId as string), {
    revalidateOnFocus: false,
  });
  return { report: data ?? null, loading: loading || (!!user && isLoading), error: error as Error | undefined, retry: () => mutate(), guest: !loading && !user };
}
