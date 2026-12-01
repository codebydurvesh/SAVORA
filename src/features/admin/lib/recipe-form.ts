import { IMG_HOSTS } from '@/lib/security/headers';
import type { AdminRecipeDetail } from '../types';

/**
 * Pure logic behind the admin recipe form: values, client-side validation, the multipart body and the mapping of the
 * server's field errors. Same multipart conventions as `recipes/create` (ingredients / steps as JSON strings), plus
 * `imageUrl` when no file is uploaded. The server re-validates everything; this only saves a round trip.
 */

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_URL_LENGTH = 1000;
export const MAX_ROWS = 60;
export const MAX_TAGS = 20;

/** Hosts the page CSP lets an `<img>` load from (the API only accepts `imageUrl` values on these origins). */
export const ALLOWED_IMAGE_HOSTS: string[] = IMG_HOSTS.map((h) => new URL(h).host);

export type ImageMode = 'keep' | 'file' | 'url';
export type FormMode = 'create' | 'edit';

export interface RecipeFormValues {
  title: string;
  description: string;
  category: string;
  dietType: string;
  difficulty: string;
  cuisine: string;
  /** numbers stay strings while editing so a field can be empty mid-typing */
  prepTime: string;
  cookTime: string;
  servings: string;
  /** comma separated */
  tags: string;
  ingredients: Array<{ name: string; quantity: string }>;
  steps: string[];
  imageMode: ImageMode;
  imageFile: File | null;
  imageUrl: string;
}

export function emptyRecipeValues(): RecipeFormValues {
  return {
    title: '',
    description: '',
    category: 'Lunch',
    dietType: 'Balanced',
    difficulty: 'Medium',
    cuisine: '',
    prepTime: '15',
    cookTime: '30',
    servings: '2',
    tags: '',
    ingredients: [{ name: '', quantity: '' }],
    steps: [''],
    imageMode: 'file',
    imageFile: null,
    imageUrl: '',
  };
}

/** Pre-fills the form from `GET /api/admin/recipes/:id`; the current image is kept unless the admin replaces it. */
export function valuesFromDetail(d: AdminRecipeDetail): RecipeFormValues {
  const steps = [...d.steps].sort((a, b) => a.stepNumber - b.stepNumber).map((s) => s.instruction);
  return {
    title: d.title,
    description: d.description,
    category: d.category,
    dietType: d.dietType,
    difficulty: d.difficulty,
    cuisine: d.cuisine ?? '',
    prepTime: String(d.prepTime),
    cookTime: String(d.cookTime),
    servings: String(d.servings),
    tags: d.tags.join(', '),
    ingredients: d.ingredients.length ? d.ingredients.map((i) => ({ name: i.name, quantity: i.quantity })) : [{ name: '', quantity: '' }],
    steps: steps.length ? steps : [''],
    imageMode: 'keep',
    imageFile: null,
    imageUrl: '',
  };
}

export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

// ------------------------------------------------------------------------------------------------------------- images

/** `null` when the file is acceptable, else the message to show. */
export function validateImageFile(file: { type: string; size: number }): string | null {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) return 'Image must be a JPEG, PNG or WebP file';
  if (file.size > MAX_IMAGE_BYTES) return 'Image must be 4 MB or smaller';
  if (file.size === 0) return 'That file is empty';
  return null;
}

/** `null` when the URL is acceptable: https, no credentials, and an origin the CSP / API allow (compared by parsed origin). */
export function validateImageUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return 'Enter an image URL';
  if (value.length > MAX_IMAGE_URL_LENGTH) return 'That URL is too long';
  if (value.startsWith('/')) return 'Local /images/... paths are not accepted here. Use an https URL on an allowed host';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Enter a full URL starting with https://';
  }
  if (url.protocol !== 'https:') return 'The image URL must start with https://';
  if (url.username || url.password) return 'The image URL must not contain credentials';
  if (!IMG_HOSTS.includes(url.origin)) return `Host not allowed. Use one of: ${ALLOWED_IMAGE_HOSTS.join(', ')}`;
  return null;
}

// ------------------------------------------------------------------------------------------------------------ validation

export type FieldErrors = Record<string, string>;

function wholeNumber(text: string, min: number, max: number, label: string): string | null {
  const n = Number(text);
  if (text.trim() === '' || !Number.isInteger(n)) return `${label} must be a whole number`;
  if (n < min || n > max) return `${label} must be between ${min} and ${max}`;
  return null;
}

/** Client-side checks that mirror the server schema. Keys match the server's field paths (`ingredients.0.name`, ...). */
export function validateRecipeValues(v: RecipeFormValues, mode: FormMode): FieldErrors {
  const errors: FieldErrors = {};
  if (!v.title.trim()) errors.title = 'Recipe title is required';
  else if (v.title.trim().length > 100) errors.title = 'Title can be at most 100 characters';
  if (!v.description.trim()) errors.description = 'Recipe description is required';
  else if (v.description.trim().length > 500) errors.description = 'Description can be at most 500 characters';
  if (v.cuisine.trim().length > 60) errors.cuisine = 'Cuisine can be at most 60 characters';

  const prep = wholeNumber(v.prepTime, 0, 1440, 'Prep time');
  if (prep) errors.prepTime = prep;
  const cook = wholeNumber(v.cookTime, 0, 1440, 'Cook time');
  if (cook) errors.cookTime = cook;
  const servings = wholeNumber(v.servings, 1, 100, 'Servings');
  if (servings) errors.servings = servings;

  const tags = parseTags(v.tags);
  if (tags.length > MAX_TAGS) errors.tags = `Use at most ${MAX_TAGS} tags`;
  else if (tags.some((t) => t.length > 30)) errors.tags = 'Each tag can be at most 30 characters';

  if (v.ingredients.length > MAX_ROWS) errors.ingredients = `Use at most ${MAX_ROWS} ingredients`;
  v.ingredients.forEach((row, i) => {
    if (!row.name.trim()) errors[`ingredients.${i}.name`] = 'Ingredient name is required';
    if (!row.quantity.trim()) errors[`ingredients.${i}.quantity`] = 'Ingredient quantity is required';
  });
  if (v.steps.length > MAX_ROWS) errors.steps = `Use at most ${MAX_ROWS} steps`;
  v.steps.forEach((step, i) => {
    if (!step.trim()) errors[`steps.${i}.instruction`] = 'Step instruction is required';
  });

  if (v.imageMode === 'file') {
    if (!v.imageFile) errors.image = 'Choose an image file';
    else {
      const fileError = validateImageFile(v.imageFile);
      if (fileError) errors.image = fileError;
    }
  } else if (v.imageMode === 'url') {
    const urlError = validateImageUrl(v.imageUrl);
    if (urlError) errors.image = urlError;
  } else if (mode === 'create') {
    errors.image = 'A recipe needs an image: upload a file or paste an image URL';
  }
  return errors;
}

// -------------------------------------------------------------------------------------------------------- request body

/**
 * The multipart body for POST / PUT `/api/admin/recipes`. Ingredients and steps are JSON strings (like `recipes/create`),
 * tags a JSON array string, numbers plain strings. On edit with `imageMode: 'keep'` neither `image` nor `imageUrl` is
 * sent, so the current picture stays. Blank `cuisine` is sent as `''` (the server reads it as "none" / "clear").
 */
export function buildRecipeFormData(v: RecipeFormValues): FormData {
  const body = new FormData();
  body.append('title', v.title.trim());
  body.append('description', v.description.trim());
  body.append('category', v.category);
  body.append('dietType', v.dietType);
  body.append('difficulty', v.difficulty);
  body.append('cuisine', v.cuisine.trim());
  body.append('prepTime', String(Number(v.prepTime)));
  body.append('cookTime', String(Number(v.cookTime)));
  body.append('servings', String(Number(v.servings)));
  body.append('tags', JSON.stringify(parseTags(v.tags)));
  body.append('ingredients', JSON.stringify(v.ingredients.map((i) => ({ name: i.name.trim(), quantity: i.quantity.trim() }))));
  body.append('steps', JSON.stringify(v.steps.map((instruction, i) => ({ stepNumber: i + 1, instruction: instruction.trim() }))));
  if (v.imageMode === 'file' && v.imageFile) body.append('image', v.imageFile);
  else if (v.imageMode === 'url') body.append('imageUrl', v.imageUrl.trim());
  return body;
}

// ---------------------------------------------------------------------------------------------------- server field errors

const KNOWN_FIELDS = new Set(['title', 'description', 'category', 'dietType', 'difficulty', 'cuisine', 'prepTime', 'cookTime', 'servings', 'tags', 'ingredients', 'steps']);

export interface MappedServerErrors {
  /** by field path (`title`, `ingredients.0.name`, `image`) */
  fields: FieldErrors;
  /** everything that has no input of its own (`_` and unknown keys), as readable lines */
  general: string[];
}

/** Splits `ApiClientError.errors` into per-input messages and a general list. `image` and `imageUrl` share one slot. */
export function mapServerErrors(errors: Record<string, string[]> | undefined): MappedServerErrors {
  const fields: FieldErrors = {};
  const general: string[] = [];
  for (const [key, messages] of Object.entries(errors ?? {})) {
    const message = messages.filter(Boolean).join('; ');
    if (!message || (key.startsWith('_') && key !== '_')) continue; // `_retryAfterSec` and friends are not for people
    const first = key.split('.')[0];
    if (key === 'image' || key === 'imageUrl') fields.image = fields.image ? `${fields.image}; ${message}` : message;
    else if (KNOWN_FIELDS.has(first)) fields[key] = message;
    else general.push(key === '_' ? message : `${key}: ${message}`);
  }
  return { fields, general };
}
