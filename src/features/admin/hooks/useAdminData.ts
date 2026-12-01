'use client';

import useSWR from 'swr';
import {
  adminKeys,
  fetchAdminOverview,
  fetchAdminRecipe,
  fetchAdminRecipes,
  fetchAdminUsers,
  fetchCartAnalytics,
  type RecipesQuery,
  type UsersQuery,
} from '../client';

/** Same posture as the security hooks: no refetch storms on focus, keep the old rows while a new page / filter loads, show errors once. */
const LISTS = { revalidateOnFocus: false, keepPreviousData: true, shouldRetryOnError: false } as const;

export function useAdminOverview() {
  return useSWR(adminKeys.overview(), fetchAdminOverview, LISTS);
}

export function useAdminUsers(query: UsersQuery) {
  return useSWR(adminKeys.users(query), () => fetchAdminUsers(query), LISTS);
}

export function useAdminRecipes(query: RecipesQuery) {
  return useSWR(adminKeys.recipes(query), () => fetchAdminRecipes(query), LISTS);
}

/** `id = null` keeps the request idle (modal closed / creating). Not `keepPreviousData`: a form must never show another recipe. */
export function useAdminRecipe(id: string | null) {
  return useSWR(id ? adminKeys.recipe(id) : null, () => fetchAdminRecipe(id as string), {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    shouldRetryOnError: false,
  });
}

export function useCartAnalytics(days: number) {
  return useSWR(adminKeys.cart(days), () => fetchCartAnalytics(days), LISTS);
}
