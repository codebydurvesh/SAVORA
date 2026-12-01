import { z } from 'zod';
import { jsonField } from '@/lib/api';
import { RECIPE_CATEGORIES, RECIPE_DIET_TYPES, RECIPE_DIFFICULTIES } from '@/lib/constants';
import { IMG_HOSTS } from '@/lib/security/headers';
import { plainText } from '@/lib/security/markup';

/** Zod schemas + form helpers for the admin API (shared by the route files, which may only export handlers). */

export const ADMIN_DEFAULT_LIMIT = 10;
export const ADMIN_MAX_LIMIT = 50;

const pageField = z.coerce.number().int().min(1).max(10_000).default(1);
const limitField = z.coerce.number().int().min(1).max(ADMIN_MAX_LIMIT).default(ADMIN_DEFAULT_LIMIT);
const searchField = z.string().trim().max(100).optional();

export const userListQuerySchema = z.object({
  search: searchField,
  status: z.enum(['all', 'active', 'blocked']).default('all'),
  page: pageField,
  limit: limitField,
});

/** Strict: `{ blocked: true, role: 'admin' }` must not be silently accepted as "just block". */
export const blockBodySchema = z
  .object({ blocked: z.boolean({ required_error: 'blocked is required', invalid_type_error: 'blocked must be true or false' }) })
  .strict();

export const recipeListQuerySchema = z.object({
  search: searchField,
  category: z.enum(RECIPE_CATEGORIES).optional(),
  page: pageField,
  limit: limitField,
});

// ------------------------------------------------------------------------------------------------------ recipe form

/** Hosts the CSP `img-src` allows, as `host` strings for error messages (`res.cloudinary.com, images.pexels.com, ...`). */
export function allowedImageHosts(): string[] {
  return IMG_HOSTS.map((h) => new URL(h).host);
}

/**
 * `imageUrl` must be https AND on an `IMG_HOSTS` origin, otherwise the page CSP would block the picture. Compared by
 * parsed origin, never by prefix (`https://res.cloudinary.com.evil.example` and `https://res.cloudinary.com@evil.example`
 * both fail). The normalised `href` is what gets stored.
 */
export const imageUrlSchema = z
  .string()
  .trim()
  .max(1000, 'imageUrl is too long')
  .transform((value, ctx) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'imageUrl must be a valid URL' });
      return z.NEVER;
    }
    if (url.protocol !== 'https:' || url.username || url.password || !IMG_HOSTS.includes(url.origin)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `imageUrl must be an https URL on an allowed image host (${allowedImageHosts().join(', ')})`,
      });
      return z.NEVER;
    }
    return url.href;
  });

// Every free-text field goes through plainText(): the body WAF does not inspect multipart bodies, so this is the XSS gate.
const ingredientLine = z.object({
  name: plainText(100, { message: 'Ingredient name is required' }),
  quantity: plainText(60, { message: 'Ingredient quantity is required' }),
});

const stepLine = z.object({
  stepNumber: z.coerce.number().int().min(1).optional(),
  instruction: plainText(1000, { message: 'Step instruction is required' }),
});

/** comma separated ("dal, comfort") or a JSON array string; every tag is plain text. */
const tagsField = z.preprocess(
  (v) => {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    if (t.startsWith('[')) {
      try {
        return JSON.parse(t);
      } catch {
        return v;
      }
    }
    return t ? t.split(',').map((s) => s.trim()).filter(Boolean) : [];
  },
  z.array(plainText(30)).max(20, 'Use at most 20 tags')
);

const recipeShape = {
  title: plainText(100, { message: 'Recipe title is required' }),
  description: plainText(500, { message: 'Recipe description is required' }),
  ingredients: jsonField(z.array(ingredientLine).min(1, 'Add at least one ingredient').max(60)),
  steps: jsonField(z.array(stepLine).min(1, 'Add at least one step').max(60)),
  prepTime: z.coerce.number().int().min(0).max(1440),
  cookTime: z.coerce.number().int().min(0).max(1440),
  servings: z.coerce.number().int().min(1).max(100),
  difficulty: z.enum(RECIPE_DIFFICULTIES),
  category: z.enum(RECIPE_CATEGORIES),
  dietType: z.enum(RECIPE_DIET_TYPES),
  cuisine: plainText(60),
  tags: tagsField,
  imageUrl: imageUrlSchema,
};

/** POST: title, description, ingredients and steps are required; the rest default like `POST /api/recipes`. */
export const createRecipeSchema = z.object({
  title: recipeShape.title,
  description: recipeShape.description,
  ingredients: recipeShape.ingredients,
  steps: recipeShape.steps,
  prepTime: recipeShape.prepTime.default(0),
  cookTime: recipeShape.cookTime.default(0),
  servings: recipeShape.servings.default(1),
  difficulty: recipeShape.difficulty.default('Medium'),
  category: recipeShape.category.default('Lunch'),
  dietType: recipeShape.dietType.default('Balanced'),
  cuisine: recipeShape.cuisine.optional(),
  tags: recipeShape.tags.optional(),
  imageUrl: recipeShape.imageUrl.optional(),
});

/** PUT: every field optional - what is sent is validated and replaced, what is omitted stays as it is. */
export const updateRecipeSchema = z.object(recipeShape).partial();

export type CreateRecipeInput = z.infer<typeof createRecipeSchema>;
export type UpdateRecipeInput = z.infer<typeof updateRecipeSchema>;

/** The only form keys the recipe endpoints read (so `source`, `author`, `likes`, ... can never be mass-assigned). */
const RECIPE_FORM_KEYS = [
  'title',
  'description',
  'ingredients',
  'steps',
  'prepTime',
  'cookTime',
  'servings',
  'difficulty',
  'category',
  'dietType',
  'cuisine',
  'tags',
  'imageUrl',
] as const;

/** A blank value means "not provided" for these (HTML forms send `''` for untouched inputs). */
const BLANK_MEANS_ABSENT = new Set(['prepTime', 'cookTime', 'servings', 'difficulty', 'category', 'dietType', 'imageUrl']);

/**
 * Reads the text fields of a multipart recipe form. Required text fields keep a blank value so validation reports it;
 * `cuisine` / `tags` blank means "none" on create and "clear it" on update (`clear`).
 */
export function collectRecipeFields(form: FormData): { fields: Record<string, unknown>; clear: { cuisine: boolean; tags: boolean } } {
  const fields: Record<string, unknown> = {};
  const clear = { cuisine: false, tags: false };
  for (const key of RECIPE_FORM_KEYS) {
    const value = form.get(key);
    if (typeof value !== 'string') continue;
    if (value.trim() === '') {
      if (key === 'cuisine') clear.cuisine = true;
      else if (key === 'tags') clear.tags = true;
      else if (!BLANK_MEANS_ABSENT.has(key)) fields[key] = value; // required text: let validation say "is required"
      continue;
    }
    fields[key] = value;
  }
  return { fields, clear };
}
