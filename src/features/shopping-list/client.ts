import { apiFetch } from '@/lib/client/api';
import type {
  CompleteResult,
  InsightsDTO,
  ListStatus,
  ListSummaryDTO,
  ShoppingItemDTO,
  ShoppingListDTO,
  SourcesDTO,
  StoreViewDTO,
  SuggestionsResponse,
  ListTotalsDTO,
  StorageLocation,
} from './types';

const base = '/shopping-lists';

export type GenerateBody =
  | { source: 'meal_plan'; mealPlanId: string; name?: string; budget?: number; applyPantry?: boolean }
  | { source: 'recipes'; recipeIds: string[]; servings?: Record<string, number>; name?: string; budget?: number; applyPantry?: boolean };

export type AddItemBody = { text: string } | { name: string; quantity?: number; unit?: 'g' | 'kg' | 'ml' | 'l' | 'piece'; notes?: string; addedBy?: 'user' | 'ai' };

/** Browser fetchers for `/api/shopping-lists/**` (envelope unwrapped by `apiFetch`). */
export const shoppingApi = {
  lists: (status: ListStatus | 'all' = 'active') => apiFetch<ListSummaryDTO[]>(base, { query: { status } }),
  get: (id: string) => apiFetch<ShoppingListDTO>(`${base}/${id}`),
  create: (name: string, budget?: number) => apiFetch<ShoppingListDTO>(base, { method: 'POST', body: { name, budget } }),
  generate: (body: GenerateBody) => apiFetch<ShoppingListDTO>(`${base}/generate`, { method: 'POST', body }),
  insights: () => apiFetch<InsightsDTO>(`${base}/insights`),
  sources: (q?: string) => apiFetch<SourcesDTO>(`${base}/sources`, { query: { q } }),
  patch: (id: string, body: { name?: string; budget?: number | null; status?: ListStatus; actualTotal?: number | null }) =>
    apiFetch<ShoppingListDTO>(`${base}/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiFetch<{ deleted: true }>(`${base}/${id}`, { method: 'DELETE' }),
  duplicate: (id: string, name?: string) => apiFetch<ShoppingListDTO>(`${base}/${id}/duplicate`, { method: 'POST', body: { name } }),
  addItem: (id: string, body: AddItemBody) => apiFetch<ShoppingListDTO>(`${base}/${id}/items`, { method: 'POST', body }),
  bulk: (id: string, body: { op: 'check' | 'uncheck'; itemIds?: string[]; aisle?: string; all?: boolean }) =>
    apiFetch<ShoppingListDTO>(`${base}/${id}/items`, { method: 'PATCH', body }),
  patchItem: (id: string, itemId: string, body: { checked?: boolean; notes?: string | null; quantity?: number; storeIngredient?: string | null }) =>
    apiFetch<{ item: ShoppingItemDTO; totals: ListTotalsDTO }>(`${base}/${id}/items/${itemId}`, { method: 'PATCH', body }),
  deleteItem: (id: string, itemId: string) => apiFetch<{ totals: ListTotalsDTO }>(`${base}/${id}/items/${itemId}`, { method: 'DELETE' }),
  addRecipes: (id: string, body: { recipeIds: string[]; servings?: Record<string, number> }) =>
    apiFetch<ShoppingListDTO>(`${base}/${id}/add-recipes`, { method: 'POST', body }),
  store: (id: string) => apiFetch<StoreViewDTO>(`${base}/${id}/store`),
  suggestions: (id: string, refresh = false) => apiFetch<SuggestionsResponse>(`${base}/${id}/suggestions`, { method: 'POST', body: { refresh } }),
  complete: (id: string, body: { moveToPantry: boolean; actualTotal?: number; itemIds?: string[]; locations?: Record<string, StorageLocation> }) =>
    apiFetch<CompleteResult>(`${base}/${id}/complete`, { method: 'POST', body }),
};

/** Deep link to a list. */
export const listHref = (id: string): string => `/shopping-list?list=${id}`;
