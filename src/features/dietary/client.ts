/** Browser fetchers for the dietary API (all go through `apiFetch`: cookies, envelope, one silent token refresh). */
import { apiFetch } from '@/lib/client/api';
import type { ProfilePatch } from './lib/profile';
import type { DietId, ProfileDTO, SafeRecipesResponse, SafetyReport, ScanResult, ScanSummary } from './types';

export const getProfile = () => apiFetch<ProfileDTO>('/dietary/profile');

export const saveProfile = (patch: ProfilePatch) => apiFetch<ProfileDTO>('/dietary/profile', { method: 'PUT', body: patch });

export const checkRecipe = (recipeId: string) => apiFetch<SafetyReport>('/dietary/check', { method: 'POST', body: { recipeId } });

export const checkIngredients = (ingredients: string[], profile?: ProfilePatch) =>
  apiFetch<SafetyReport>('/dietary/check', { method: 'POST', body: { ingredients, ...(profile ? { profile } : {}) } });

export interface SafeRecipesQuery {
  mode: 'safe' | 'all';
  category?: string;
  search?: string;
  sort?: 'newest' | 'safety';
  minScore?: number;
  diet?: DietId | 'none';
  strictIntolerances?: boolean;
  page?: number;
  limit?: number;
}

export const listSafeRecipes = (q: SafeRecipesQuery) =>
  apiFetch<SafeRecipesResponse>('/dietary/recipes', {
    query: {
      mode: q.mode,
      category: q.category,
      search: q.search,
      sort: q.sort,
      minScore: q.minScore,
      diet: q.diet,
      strictIntolerances: q.strictIntolerances ? 1 : undefined,
      page: q.page,
      limit: q.limit,
    },
  });

export const scanLabel = (text: string, deep: boolean) => apiFetch<ScanResult>('/dietary/scan-label', { method: 'POST', body: { text, deep } });

export const listScans = () => apiFetch<ScanSummary[]>('/dietary/scans');
export const getScanText = (id: string) => apiFetch<{ _id: string; text: string }>(`/dietary/scans/${id}`);
export const deleteScan = (id: string) => apiFetch<{ deleted: boolean }>(`/dietary/scans/${id}`, { method: 'DELETE' });

export interface ProfileSuggestion {
  suggestion: ProfilePatch;
  matched: string[];
  meta: { engine: 'ai' | 'rules'; model?: string; cached?: boolean; aiSkippedBecause?: string };
}

/** "Describe yourself" -> a suggestion for the wizard to review (nothing is saved). */
export const suggestProfile = (text: string) => apiFetch<ProfileSuggestion>('/dietary/profile/suggest', { method: 'POST', body: { text } });
