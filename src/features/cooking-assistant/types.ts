/** Shared types for the cooking-assistant feature (isomorphic: no server or browser imports). */

export type Engine = 'ai' | 'rules';
export type Surface = 'cook' | 'page' | 'global';

export interface CookIngredient {
  name: string;
  quantity: string;
  foodId?: string;
  grams?: number;
}

export interface CookStep {
  number: number;
  text: string;
}

/** The slice of a recipe that cook mode and the assistant need (adapted from the Recipe model, see `lib/adapt.ts`). */
export interface CookRecipe {
  id: string;
  title: string;
  description: string;
  imageUrl?: string;
  servings: number;
  prepTime: number;
  cookTime: number;
  difficulty: string;
  cuisine?: string;
  allergens: string[];
  dietTags: string[];
  ingredients: CookIngredient[];
  steps: CookStep[];
}

/** The part of `User.profile` the assistant reads. Allergens/diet are always read server-side for the LLM. */
export interface AssistantProfile {
  dietType?: string;
  allergens?: string[];
  intolerances?: string[];
  dislikedIngredients?: string[];
  cookingSkill?: string;
  householdSize?: number;
}

export interface TimerSpec {
  /** offsets into the ORIGINAL step text */
  start: number;
  end: number;
  text: string;
  lowSec: number;
  highSec: number;
  label: string;
  perSide?: boolean;
}

export interface TempSpec {
  start: number;
  end: number;
  text: string;
  c: number;
  f: number;
  /** true when only one unit was written and the other is converted */
  approx: boolean;
}

export interface ChatMessageDTO {
  _id?: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
  stepIndex?: number;
  meta?: { engine: Engine; interrupted?: boolean };
}

export interface SessionSummary {
  _id: string;
  title: string;
  surface: Surface;
  recipe?: string;
  recipeTitle?: string;
  lastMessageAt: string;
  messageCount: number;
  preview: string;
}

export interface SessionDTO extends SessionSummary {
  messages: ChatMessageDTO[];
}

export interface ChatRequest {
  message: string;
  sessionId?: string;
  recipeId?: string;
  stepIndex?: number;
  servings?: number;
  surface?: Surface;
}

export interface KnowledgeLink {
  label: string;
  href: string;
}

export interface RuleAnswer {
  text: string;
  intent: string;
  confidence: number;
  links?: KnowledgeLink[];
}
