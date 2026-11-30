/** Browser fetchers for the recommendations API (all go through `apiFetch`: cookies + one silent token refresh). */
import { apiFetch } from '@/lib/client/api';
import type { ChefRequest, InteractionEventInput } from './schemas';
import type {
  ChefResponse,
  EvaluationResponse,
  ExplainResponse,
  ForYouResponse,
  MoodFilters,
  MoodResponse,
  RecMode,
  SimilarResponse,
  TasteSummary,
} from './types';

export interface ForYouParams {
  mode?: RecMode;
  limit?: number;
  category?: string;
  maxMinutes?: number;
}

export const getForYou = (p: ForYouParams = {}) =>
  apiFetch<ForYouResponse>('/recommendations/for-you', { query: { mode: p.mode, limit: p.limit, category: p.category, maxMinutes: p.maxMinutes } });

export const getSimilar = (recipeId: string, limit = 6) =>
  apiFetch<SimilarResponse>(`/recommendations/similar/${recipeId}`, { query: { limit } });

export const postInteractions = (events: InteractionEventInput[]) =>
  apiFetch<{ logged: number; skipped: number }>('/recommendations/interactions', { method: 'POST', body: { events } });

export const undoDismiss = (recipeId: string) =>
  apiFetch<{ removed: number }>('/recommendations/interactions', { method: 'DELETE', query: { recipeId, type: 'dismiss' } });

/**
 * Fire-and-forget implicit feedback. Only call it for a logged-in user (it needs the session cookie).
 * Never throws and never blocks the UI.
 */
export function logInteraction(event: InteractionEventInput): void {
  postInteractions([event]).catch(() => undefined);
}

export const postMood = (body: { query?: string; filters?: MoodFilters; limit?: number }) =>
  apiFetch<MoodResponse>('/recommendations/mood', { method: 'POST', body });

export const postChef = (body: Partial<ChefRequest> & { ingredients: string[] }) =>
  apiFetch<ChefResponse>('/recommendations/chef', { method: 'POST', body });

export const postExplain = (recipeIds: string[]) =>
  apiFetch<ExplainResponse>('/recommendations/explain', { method: 'POST', body: { recipeIds } });

export const getTaste = () => apiFetch<TasteSummary>('/recommendations/taste');

export const getEvaluation = () => apiFetch<EvaluationResponse>('/recommendations/evaluate');
