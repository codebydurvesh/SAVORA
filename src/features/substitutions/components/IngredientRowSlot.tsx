import type { RecipeDTO, RecipeIngredientDTO } from '@/types/recipe';

/**
 * STUB (CONV): rendered next to each ingredient on the recipe detail page
 * (e.g. a small "swap" button). The substitutions feature owner replaces this file's content.
 */
export default function IngredientRowSlot({
  recipe,
  ingredient,
  index,
}: {
  recipe: RecipeDTO;
  ingredient: RecipeIngredientDTO;
  index: number;
}) {
  void recipe;
  void ingredient;
  void index;
  return null;
}
