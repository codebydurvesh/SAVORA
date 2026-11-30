/** Browser fetchers for the meal planner (thin wrappers over `apiFetch`, which unwraps the envelope). */
import { apiFetch } from '@/lib/client/api';
import type { Alternative, GenerateInput, GenerateResult, PlanSettings, PlanSummary, PlanView, PlannerDiet, Slot, Targets } from './types';

export interface ReoptimizeInput {
  scope: 'unlocked' | 'day' | 'meal';
  dayIndex?: number;
  slot?: Slot;
  dietType?: PlannerDiet;
  budget?: number;
  targets?: Targets;
  settings?: Partial<Omit<PlanSettings, 'constraints'>> & { constraints?: Partial<PlanSettings['constraints']> };
  seedNonce?: number;
}

export type MealEditInput =
  | { action: 'set'; dayIndex: number; slot: Slot; recipeId: string; portion?: number; locked?: boolean }
  | { action: 'clear' | 'lock' | 'unlock'; dayIndex: number; slot: Slot }
  | { action: 'portion'; dayIndex: number; slot: Slot; portion: number }
  | { action: 'custom'; dayIndex: number; slot: Slot; customTitle: string };

export const planApi = {
  list: (status?: 'draft' | 'active' | 'archived', limit = 30) => apiFetch<PlanSummary[]>('/meal-plans', { query: { status, limit } }),
  get: (id: string) => apiFetch<PlanView>(`/meal-plans/${id}`),
  generate: (body: GenerateInput) => apiFetch<GenerateResult>('/meal-plans/generate', { method: 'POST', body }),
  create: (body: { name?: string; weekStart: string; dietType: PlannerDiet; budget: number; householdSize: number }) =>
    apiFetch<PlanView>('/meal-plans', { method: 'POST', body }),
  patch: (id: string, body: { name?: string; status?: 'draft' | 'active' | 'archived'; budget?: { weekly: number }; targets?: Targets }) =>
    apiFetch<PlanView>(`/meal-plans/${id}`, { method: 'PATCH', body }),
  remove: (id: string) => apiFetch<{ deleted: boolean }>(`/meal-plans/${id}`, { method: 'DELETE' }),
  editMeal: (id: string, body: MealEditInput) => apiFetch<PlanView>(`/meal-plans/${id}/meals`, { method: 'PATCH', body }),
  addMeal: (id: string, body: { dayIndex: number; slot: Slot; recipeId: string; servings?: number; locked?: boolean }) =>
    apiFetch<PlanView>(`/meal-plans/${id}/add-meal`, { method: 'POST', body }),
  alternatives: (id: string, dayIndex: number, slot: Slot, limit = 8) =>
    apiFetch<{ alternatives: Alternative[] }>(`/meal-plans/${id}/alternatives`, { query: { dayIndex, slot, limit } }),
  reoptimize: (id: string, body: ReoptimizeInput) => apiFetch<GenerateResult>(`/meal-plans/${id}/reoptimize`, { method: 'POST', body }),
  /** F7 (ARCHITECTURE 8b): build a shopping list from the plan; the response carries the new list's `_id`. */
  exportToShoppingList: (mealPlanId: string, name?: string) =>
    apiFetch<{ _id: string }>('/shopping-lists/generate', { method: 'POST', body: { source: 'meal_plan', mealPlanId, name } }),
};
