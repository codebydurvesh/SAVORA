/**
 * Card-badge helper (loaded lazily by `RecipeCardBadges` so the food catalogue lands in its own chunk).
 * It runs the SAME pure pipeline as the API (`analyzeRecipe`), so cards, the detail page and log entries agree.
 */
import type { Nutrients } from '@/lib/food';
import type { NutriScoreResult } from '../types';
import { analyzeRecipe, type RecipeLike } from './analyzer';

export interface RecipeBadgeData {
  caloriesPerServing: number;
  perServing: Nutrients;
  nutriScore: NutriScoreResult | null;
  coverage: number;
}

const CACHE = new Map<string, RecipeBadgeData>();
const CACHE_LIMIT = 500;

/** Memoised by `key` (recipe id + updatedAt). Returns null when the recipe has no usable ingredients. */
export function recipeBadgeData(recipe: RecipeLike, key?: string): RecipeBadgeData | null {
  if (key) {
    const hit = CACHE.get(key);
    if (hit) return hit;
  }
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) return null;
  const a = analyzeRecipe(recipe);
  if (a.items.length === 0) return null;
  const data: RecipeBadgeData = {
    caloriesPerServing: Math.round(a.perServing.calories),
    perServing: a.perServing,
    nutriScore: a.nutriScore,
    coverage: a.coverage.score,
  };
  if (key) {
    if (CACHE.size >= CACHE_LIMIT) CACHE.clear();
    CACHE.set(key, data);
  }
  return data;
}

/** Nutri-Score of a recipe, or null when it cannot be rated reliably (< 50 g recognised, < 60 % coverage). */
export function recipeNutriScore(recipe: RecipeLike, key?: string): NutriScoreResult | null {
  return recipeBadgeData(recipe, key)?.nutriScore ?? null;
}
