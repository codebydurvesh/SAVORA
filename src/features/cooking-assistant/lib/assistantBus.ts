/**
 * Tiny DOM-event bus: lets RecipeDetailSlot open the floating GlobalAssistant (they live in different React trees, and the layout
 * cannot host a shared provider). Detail: which recipe to attach and an optional prompt (prefilled, or sent right away).
 */
export const ASSISTANT_OPEN_EVENT = 'savora:assistant-open';

export interface AssistantOpenDetail {
  recipeId?: string;
  recipeTitle?: string;
  prompt?: string;
  /** send `prompt` immediately instead of just prefilling the input */
  send?: boolean;
}

export function openAssistant(detail: AssistantOpenDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<AssistantOpenDetail>(ASSISTANT_OPEN_EVENT, { detail }));
}
