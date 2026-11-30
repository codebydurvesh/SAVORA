/** Browser fetchers for the pantry API (all return the unwrapped `data`). CLIENT-SAFE. */
import { apiFetch } from '@/lib/client/api';
import type { CreateItemInput, UpdateItemInput, ResolveInput } from './schemas';
import type { Analytics, ChefResult, PantryItemDTO, PantryMatchDTO, ParseResult, Prediction, UseItUpResult } from './types';
import type { CookResultDTO, ResolveResultDTO } from './types';

/** Input for `createItems` (dates as ISO strings; the server coerces them). */
export type CreateItemBody = Omit<CreateItemInput, 'purchasedAt' | 'expiresAt'> & { purchasedAt?: string; expiresAt?: string };
export type UpdateItemBody = Omit<UpdateItemInput, 'expiresAt'> & { expiresAt?: string };

export const pantryApi = {
  list: (status: 'active' | 'all' = 'active') => apiFetch<PantryItemDTO[]>('/pantry', { query: { status, sort: 'expiry' } }),
  create: (items: CreateItemBody[]) => apiFetch<{ created: PantryItemDTO[] }>('/pantry', { method: 'POST', body: { items } }),
  update: (id: string, patch: UpdateItemBody) => apiFetch<PantryItemDTO>(`/pantry/${id}`, { method: 'PATCH', body: patch }),
  remove: (id: string) => apiFetch<{ deleted: true }>(`/pantry/${id}`, { method: 'DELETE' }),
  resolve: (id: string, body: ResolveInput) => apiFetch<ResolveResultDTO>(`/pantry/${id}/resolve`, { method: 'POST', body }),
  parse: (text: string, useAi = true) => apiFetch<ParseResult>('/pantry/parse', { method: 'POST', body: { text, useAi } }),
  predict: (q: { name: string; location?: string; opened?: boolean; cooked?: boolean }) =>
    apiFetch<Prediction>('/pantry/predict', { query: q }),
  useItUp: (q: { limit?: number; maxMissing?: number; respectProfile?: boolean }) => apiFetch<UseItUpResult>('/pantry/use-it-up', { query: q }),
  match: (recipeId: string) => apiFetch<PantryMatchDTO>(`/pantry/match/${recipeId}`),
  chef: (body: { itemIds?: string[]; extra?: string; servings?: number; maxMinutes?: number; variant?: number; forceRules?: boolean }) =>
    apiFetch<ChefResult>('/pantry/leftover-chef', { method: 'POST', body }),
  cook: (recipeId: string, opts: { servings?: number; dryRun: boolean }) =>
    apiFetch<CookResultDTO>('/pantry/cook', { method: 'POST', body: { recipeId, ...opts } }),
  analytics: (weeks = 8) => apiFetch<Analytics>('/pantry/analytics', { query: { weeks } }),
};

/** The shopping-list feature's endpoint (ARCHITECTURE 8b); it subtracts the pantry itself. */
export const shoppingListApi = {
  generateForRecipe: (recipeId: string) =>
    apiFetch<{ _id: string }>('/shopping-lists/generate', { method: 'POST', body: { source: 'recipes', recipeIds: [recipeId] } }),
};
