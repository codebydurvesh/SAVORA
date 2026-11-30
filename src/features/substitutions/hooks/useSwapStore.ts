'use client';

/**
 * The "swap basket": swaps a user picked in the ingredient-row popovers, shared (per recipe) with the transformer panel
 * of the same page. A tiny module-level external store (useSyncExternalStore) - no context provider needed, because
 * the row slots and the detail slot are separate islands rendered by the recipe page.
 */
import { useCallback, useSyncExternalStore } from 'react';

export interface BasketEntry {
  substituteId: string;
  substituteName: string;
  originalName: string;
}
export type Basket = Readonly<Record<number, BasketEntry>>;

const EMPTY: Basket = Object.freeze({});
const state = new Map<string, Basket>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getBasket(recipeId: string): Basket {
  return state.get(recipeId) ?? EMPTY;
}

export function setPick(recipeId: string, index: number, entry: BasketEntry | null): void {
  const cur = { ...getBasket(recipeId) } as Record<number, BasketEntry>;
  if (entry) cur[index] = entry;
  else delete cur[index];
  if (Object.keys(cur).length === 0) state.delete(recipeId);
  else state.set(recipeId, Object.freeze(cur));
  emit();
}

export function clearBasket(recipeId: string): void {
  if (state.delete(recipeId)) emit();
}

export function useSwapBasket(recipeId: string) {
  const basket = useSyncExternalStore(
    subscribe,
    () => getBasket(recipeId),
    () => EMPTY
  );
  const pick = useCallback((index: number, entry: BasketEntry) => setPick(recipeId, index, entry), [recipeId]);
  const unpick = useCallback((index: number) => setPick(recipeId, index, null), [recipeId]);
  const clear = useCallback(() => clearBasket(recipeId), [recipeId]);
  return { basket, pick, unpick, clear, count: Object.keys(basket).length };
}
