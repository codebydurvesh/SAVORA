import type { RecipeDTO } from '@/types/recipe';

export function authorName(recipe: Pick<RecipeDTO, 'author'>): string | undefined {
  const a = recipe.author;
  return a && typeof a === 'object' ? a.name : undefined;
}

export function totalMinutes(recipe: Pick<RecipeDTO, 'prepTime' | 'cookTime'>): number {
  return (recipe.prepTime || 0) + (recipe.cookTime || 0);
}

export function hasLiked(recipe: Pick<RecipeDTO, 'likes'>, userId?: string | null): boolean {
  if (!userId) return false;
  return (recipe.likes ?? []).some((id) => String(id) === String(userId));
}

export function commenterName(c: RecipeDTO['comments'][number]): string | undefined {
  return c.user && typeof c.user === 'object' ? c.user.name : undefined;
}
