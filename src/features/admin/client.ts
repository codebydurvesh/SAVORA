import { mutate } from 'swr';
import { apiFetch } from '@/lib/client/api';
import type {
  AdminOverview,
  AdminRecipeDetail,
  AdminRecipeList,
  AdminRecipeRow,
  AdminUserList,
  AdminUserRow,
  CartAnalytics,
} from './types';

/**
 * Browser fetchers for the admin APIs (everything goes through `apiFetch`: cookies, silent refresh, envelope unwrap) and
 * the SWR cache keys. Ids come from the server but are still `encodeURIComponent`-ed before they enter a URL.
 */

export type UserStatusFilter = 'all' | 'active' | 'blocked';
export const CART_WINDOWS = [7, 30, 90] as const;
export type CartWindow = (typeof CART_WINDOWS)[number];
export const PAGE_SIZE = 10;

export interface UsersQuery {
  search: string;
  status: UserStatusFilter;
  page: number;
}

export interface RecipesQuery {
  search: string;
  category: string;
  page: number;
}

/** SWR keys: `[prefix, ...params]`. The prefix is what `revalidateAdmin` matches on. */
export const adminKeys = {
  overview: () => ['admin-overview'] as const,
  users: (q: UsersQuery) => ['admin-users', q.search, q.status, q.page] as const,
  recipes: (q: RecipesQuery) => ['admin-recipes', q.search, q.category, q.page] as const,
  recipe: (id: string) => ['admin-recipe', id] as const,
  cart: (days: number) => ['admin-cart', days] as const,
};

export type AdminKeyPrefix = 'admin-overview' | 'admin-users' | 'admin-recipes' | 'admin-recipe' | 'admin-cart';

// ----------------------------------------------------------------------------------------------------------------- reads

export const fetchAdminOverview = () => apiFetch<AdminOverview>('/admin/overview');

export const fetchAdminUsers = (q: UsersQuery) =>
  apiFetch<AdminUserList>('/admin/users', { query: { search: q.search, status: q.status, page: q.page, limit: PAGE_SIZE } });

export const fetchAdminRecipes = (q: RecipesQuery) =>
  apiFetch<AdminRecipeList>('/admin/recipes', { query: { search: q.search, category: q.category, page: q.page, limit: PAGE_SIZE } });

export const fetchAdminRecipe = (id: string) => apiFetch<{ recipe: AdminRecipeDetail }>(`/admin/recipes/${encodeURIComponent(id)}`);

export const fetchCartAnalytics = (days: number) => apiFetch<CartAnalytics>('/admin/cart-analytics', { query: { days } });

// ---------------------------------------------------------------------------------------------------------------- writes

export const setUserBlocked = (id: string, blocked: boolean) =>
  apiFetch<{ user: AdminUserRow }>(`/admin/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: { blocked } });

export const deleteAdminUser = (id: string) => apiFetch<Record<string, never>>(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** `body` is the multipart form from `buildRecipeFormData` (the browser sets the boundary). */
export const createAdminRecipe = (body: FormData) =>
  apiFetch<{ recipe: AdminRecipeRow }>('/admin/recipes', { method: 'POST', formData: body });

export const updateAdminRecipe = (id: string, body: FormData) =>
  apiFetch<{ recipe: AdminRecipeRow }>(`/admin/recipes/${encodeURIComponent(id)}`, { method: 'PUT', formData: body });

export const deleteAdminRecipe = (id: string) => apiFetch<Record<string, never>>(`/admin/recipes/${encodeURIComponent(id)}`, { method: 'DELETE' });

// ----------------------------------------------------------------------------------------------------------------- cache

/**
 * Refetches every cached variant (every page / search / filter) of the given lists after a write. A user or recipe change
 * also moves the overview numbers, so callers normally pass `'admin-overview'` too.
 */
export function revalidateAdmin(...prefixes: AdminKeyPrefix[]): Promise<unknown> {
  return mutate((key) => Array.isArray(key) && prefixes.includes(key[0] as AdminKeyPrefix));
}

/** Forgets cached recipe details (no refetch) so the next "Edit" starts from the server's current copy. */
export function dropRecipeDetails(): Promise<unknown> {
  return mutate((key) => Array.isArray(key) && key[0] === 'admin-recipe', undefined, { revalidate: false });
}
