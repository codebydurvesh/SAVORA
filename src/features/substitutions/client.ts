/** Browser fetchers for the substitutions API (all go through `apiFetch`: cookies, envelope unwrap, 401 refresh). */
import { apiFetch } from '@/lib/client/api';
import type {
  Context,
  ExplainItem,
  GoalId,
  PopularItem,
  ReasonId,
  RecipeSwapsResponse,
  SubstitutesResponse,
  SuggestItem,
  TransformResultDTO,
  VoteSummary,
} from './types';

export interface SubstituteQuery {
  ingredient: string;
  recipeId?: string;
  context?: Context;
  reason?: ReasonId;
  qty?: string;
  /** csv of allergen ids */
  allergens?: string;
  diet?: string;
  useProfile?: boolean;
  limit?: number;
}

export function getSubstitutes(q: SubstituteQuery, signal?: AbortSignal): Promise<SubstitutesResponse> {
  return apiFetch<SubstitutesResponse>('/substitutions', {
    query: { ...q, useProfile: q.useProfile === false ? '0' : '1' },
    signal,
  });
}

export const getRecipeSwaps = (recipeId: string): Promise<RecipeSwapsResponse> => apiFetch<RecipeSwapsResponse>(`/substitutions/recipe/${recipeId}`);

export const getPopular = (): Promise<{ items: PopularItem[] }> => apiFetch<{ items: PopularItem[] }>('/substitutions/popular');

export const getSuggestions = (q: string, signal?: AbortSignal): Promise<{ items: SuggestItem[] }> =>
  apiFetch<{ items: SuggestItem[] }>('/substitutions/suggest', { query: { q }, signal });

export interface AiQuery {
  ingredient: string;
  context?: Context;
  reason?: ReasonId;
  qty?: string;
  allergens?: string[];
  diet?: string;
  useProfile?: boolean;
}
export const postAiSuggest = (body: AiQuery): Promise<SubstitutesResponse> => apiFetch<SubstitutesResponse>('/substitutions/ai', { method: 'POST', body });

export const postExplain = (swaps: { from: string; to: string; context?: Context }[]): Promise<{ items: ExplainItem[]; meta: { engine: string } }> =>
  apiFetch('/substitutions/explain', { method: 'POST', body: { swaps } });

export interface TransformBody {
  recipeId: string;
  goals: GoalId[];
  picks: { index: number; substituteId: string }[];
  calorieTargetPct?: number;
  useProfile?: boolean;
}
export const postTransform = (body: TransformBody, signal?: AbortSignal): Promise<TransformResultDTO> =>
  apiFetch<TransformResultDTO>('/substitutions/transform', { method: 'POST', body, signal });

export const postSaveVariant = (body: TransformBody): Promise<{ created: boolean; recipe: { _id: string; title: string } }> =>
  apiFetch('/substitutions/transform/save', { method: 'POST', body });

export const postVote = (body: { from: string; to: string; vote: 1 | -1 | 0; context?: Context | 'any' }): Promise<VoteSummary> =>
  apiFetch<VoteSummary>('/substitutions/feedback', { method: 'POST', body });
