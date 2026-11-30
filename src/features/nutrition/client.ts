/** Typed browser fetchers for /api/nutrition/** (thin wrappers over `apiFetch`, which unwraps the envelope). */
import { apiFetch } from '@/lib/client/api';
import type {
  CalcInputs,
  CalcResult,
  CoachResponse,
  DayView,
  FoodHit,
  LogEntry,
  Meal,
  NutritionAnalysis,
  RangeView,
  RecipeAnalysisResponse,
  RecipeHit,
  TargetsResponse,
} from './types';
import type { Nutrients } from '@/lib/food/types';

export type EnhanceInput = { source: 'text'; text: string; servings: number; category?: string } | { source: 'recipe'; recipeId: string; servings?: number };

export type AddEntryInput =
  | { source: 'recipe'; date: string; meal: Meal; recipeId: string; servings: number }
  | { source: 'food'; date: string; meal: Meal; foodId: string; grams: number }
  | { source: 'custom'; date: string; meal: Meal; name: string; servings: number; nutrients: Partial<Nutrients> & { calories: number } };

export type SaveTargetsInput =
  | { mode: 'calculate'; inputs: CalcInputs; saveBiometrics: boolean }
  | { mode: 'manual'; dailyCalorieTarget: number; macroTargets: { proteinG: number; carbsG: number; fatG: number } };

export const nutritionApi = {
  analyze: (text: string, servings: number, category?: string) =>
    apiFetch<NutritionAnalysis>('/nutrition/analyze', { method: 'POST', body: { text, servings, category } }),
  enhance: (input: EnhanceInput) => apiFetch<NutritionAnalysis & { recipe?: RecipeAnalysisResponse['recipe'] }>('/nutrition/analyze/enhance', { method: 'POST', body: input }),
  recipe: (id: string, servings?: number) => apiFetch<RecipeAnalysisResponse>(`/nutrition/recipe/${id}`, { query: { servings } }),
  search: (q: string, signal?: AbortSignal) => apiFetch<{ foods: FoodHit[]; recipes: RecipeHit[] }>('/nutrition/search', { query: { q }, signal }),
  calculate: (inputs: CalcInputs) => apiFetch<CalcResult>('/nutrition/calculate', { method: 'POST', body: inputs }),
  getTargets: () => apiFetch<TargetsResponse>('/nutrition/targets'),
  saveTargets: (input: SaveTargetsInput) =>
    apiFetch<{ dailyCalorieTarget: number; macroTargets: { proteinG: number; carbsG: number; fatG: number }; result?: CalcResult }>('/nutrition/targets', { method: 'PUT', body: input }),
  getDay: (date: string) => apiFetch<DayView>('/nutrition/log', { query: { date } }),
  addEntry: (input: AddEntryInput) => apiFetch<LogEntry>('/nutrition/log', { method: 'POST', body: input }),
  patchEntry: (id: string, body: { amount?: number; meal?: Meal }) => apiFetch<LogEntry>(`/nutrition/log/${id}`, { method: 'PATCH', body }),
  deleteEntry: (id: string) => apiFetch<{ deleted: true }>(`/nutrition/log/${id}`, { method: 'DELETE' }),
  getRange: (days: 7 | 30 | 90, end: string) => apiFetch<RangeView>('/nutrition/log/range', { query: { days, end } }),
  getCoach: (end: string) => apiFetch<CoachResponse>('/nutrition/coach', { query: { end } }),
};
