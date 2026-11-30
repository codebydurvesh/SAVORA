'use client';

import useSWR from 'swr';
import { useEffect, useState } from 'react';
import { getPopular, getSubstitutes, getSuggestions, type SubstituteQuery } from '../client';
import type { PopularItem, SubstitutesResponse, SuggestItem } from '../types';

/** Substitutes for the submitted query (`null` query = idle). Keyed on every filter so changing one refetches. */
export function useSubstitutes(query: SubstituteQuery | null) {
  const key = query && query.ingredient.trim() ? ['substitutions', JSON.stringify(query)] : null;
  const { data, error, isLoading, isValidating, mutate } = useSWR<SubstitutesResponse>(key, () => getSubstitutes(query as SubstituteQuery), {
    revalidateOnFocus: false,
    keepPreviousData: true,
    dedupingInterval: 5_000,
  });
  return { data, error: error as Error | undefined, loading: isLoading, validating: isValidating, mutate };
}

export function usePopular() {
  const { data, error, isLoading, mutate } = useSWR<{ items: PopularItem[] }>('substitutions-popular', getPopular, { revalidateOnFocus: false });
  return { items: data?.items ?? [], error: error as Error | undefined, loading: isLoading, reload: () => mutate() };
}

/** Debounced autocomplete (server merges graph nodes with `searchFoods`). */
export function useIngredientSuggest(text: string, delay = 160) {
  const [debounced, setDebounced] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), delay);
    return () => clearTimeout(t);
  }, [text, delay]);
  const key = debounced.length >= 1 ? ['substitutions-suggest', debounced] : null;
  const { data, isLoading } = useSWR<{ items: SuggestItem[] }>(key, () => getSuggestions(debounced), {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  return { items: debounced ? (data?.items ?? []) : [], loading: isLoading };
}
