/**
 * Recipe photos are local files named after the recipe: `public/images/recipes/<title-slug>.jpg`
 * (e.g. "Butter Chicken" -> /images/recipes/butter-chicken.jpg) and referenced from the seed data by that
 * root-relative URL. One helper owns the slug rule so the data, the checks in the tests and any future recipe agree.
 */
export const RECIPE_IMAGE_DIR = '/images/recipes';

/** Lowercase, ASCII, hyphen-separated: "Chole with Roti" -> "chole-with-roti". */
export function recipeImageSlug(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Root-relative URL of the photo for a recipe title. */
export function recipeImageUrl(title: string): string {
  return `${RECIPE_IMAGE_DIR}/${recipeImageSlug(title)}.jpg`;
}
