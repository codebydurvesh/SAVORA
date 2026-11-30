/** zod request schemas shared by the API routes and the browser client. */
import { z } from 'zod';
import { keepValid } from '@/lib/ai/json';
import { DIET_IDS } from '@/lib/food/types';
import { RECIPE_CATEGORIES, RECIPE_DIFFICULTIES } from '@/lib/constants';
import { FLAVOR_TRAITS, INTERACTION_SOURCES, INTERACTION_TYPES, REC_MODES, VIBES } from './types';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid id');

export const forYouQuerySchema = z.object({
  mode: z.enum(REC_MODES).default('balanced'),
  limit: z.coerce.number().int().min(1).max(30).default(12),
  category: z.enum(RECIPE_CATEGORIES).optional(),
  maxMinutes: z.coerce.number().int().min(5).max(240).optional(),
});
export type ForYouQuery = z.infer<typeof forYouQuerySchema>;

export const similarQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(12).default(6) });

export const interactionEventSchema = z.object({
  recipeId: objectId,
  type: z.enum(INTERACTION_TYPES),
  source: z.enum(INTERACTION_SOURCES).optional(),
  dwellMs: z.number().int().min(0).max(600_000).optional(),
});
export const interactionsBodySchema = z.object({ events: z.array(interactionEventSchema).min(1).max(10) });
export type InteractionEventInput = z.infer<typeof interactionEventSchema>;

export const undoQuerySchema = z.object({ recipeId: objectId, type: z.literal('dismiss') });

/** Structured filters (what the mood parser produces and what the UI sends back when a chip is removed). */
export const moodFiltersSchema = z.object({
  maxMinutes: z.number().int().min(5).max(240).nullable(),
  categories: z.array(z.enum(RECIPE_CATEGORIES)).max(3),
  cuisines: z.array(z.string().trim().min(2).max(30)).max(4),
  diet: z.enum([...DIET_IDS, 'none']),
  flavors: z.array(z.enum(FLAVOR_TRAITS)).max(4),
  temperature: z.enum(['hot', 'cold', 'any']),
  difficulty: z.enum(RECIPE_DIFFICULTIES).nullable(),
  include: z.array(z.string().trim().min(2).max(30)).max(6),
  exclude: z.array(z.string().trim().min(2).max(30)).max(6),
  vibe: z.array(z.enum(VIBES)).max(3),
  summary: z.string().max(120),
});

export const moodBodySchema = z
  .object({
    query: z.string().trim().min(2).max(200).optional(),
    filters: moodFiltersSchema.optional(),
    limit: z.number().int().min(1).max(24).optional(),
  })
  .refine((b) => b.query || b.filters, { message: 'Provide a query or filters' });

const ingredientName = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .regex(/^[\p{L}\p{N} .,'&()/-]+$/u, 'Ingredient contains unsupported characters');

export const chefBodySchema = z.object({
  ingredients: z.array(ingredientName).min(1).max(15),
  usePantry: z.boolean().optional(),
  maxMinutes: z.number().int().min(10).max(180).default(45),
  cuisine: z.string().trim().max(30).optional(),
  category: z.enum(RECIPE_CATEGORIES).optional(),
  diet: z.enum([...DIET_IDS, 'none']).optional(),
  servings: z.number().int().min(1).max(8).default(2),
  difficulty: z.enum(RECIPE_DIFFICULTIES).optional(),
  notes: z.string().trim().max(200).optional(),
});
export type ChefRequest = z.infer<typeof chefBodySchema>;

export const explainBodySchema = z.object({ recipeIds: z.array(objectId).min(1).max(6) });

// ------------------------------------------------------------------------------------------------
// AI output schemas (tolerant: every field has a safe fallback so one odd value never costs a repair round-trip)
// ------------------------------------------------------------------------------------------------

const cleanList = (max: number, maxLen = 30) => (v: unknown): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v
            .map((x) => String(x ?? '').replace(/[\u0000-\u001f<>`]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, maxLen))
            .filter((x) => x.length >= 2)
        ),
      ].slice(0, max)
    : [];

const enumList = <T extends readonly [string, ...string[]]>(vals: T, max: number) =>
  z
    .preprocess((v) => {
      if (!Array.isArray(v)) return [];
      const out: string[] = [];
      for (const x of v) {
        const hit = vals.find((o) => o.toLowerCase() === String(x ?? '').toLowerCase().trim());
        if (hit && !out.includes(hit)) out.push(hit);
      }
      return out.slice(0, max);
    }, z.array(z.enum(vals)).max(max))
    .catch([]);

/** What the mood-parsing LLM must return (validated + sanitised; unknown enum members are dropped). */
export const moodFiltersAiSchema = z.object({
  maxMinutes: z
    .preprocess((v) => (v === null || v === undefined || v === '' ? null : Math.round(Number(v))), z.number().int().min(5).max(240).nullable())
    .catch(null),
  categories: enumList(RECIPE_CATEGORIES, 3),
  cuisines: z.preprocess(cleanList(4), z.array(z.string().max(30)).max(4)).catch([]),
  diet: z
    .preprocess((v) => String(v ?? 'none').toLowerCase().trim().replace(/[\s-]+/g, '_'), z.enum([...DIET_IDS, 'none']))
    .catch('none'),
  flavors: enumList(FLAVOR_TRAITS, 4),
  temperature: z.preprocess((v) => String(v ?? 'any').toLowerCase().trim(), z.enum(['hot', 'cold', 'any'])).catch('any'),
  difficulty: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() ? v.trim().charAt(0).toUpperCase() + v.trim().slice(1).toLowerCase() : null),
      z.enum(RECIPE_DIFFICULTIES).nullable()
    )
    .catch(null),
  include: z.preprocess(cleanList(6), z.array(z.string().max(30)).max(6)).catch([]),
  exclude: z.preprocess(cleanList(6), z.array(z.string().max(30)).max(6)).catch([]),
  vibe: enumList(VIBES, 3),
  summary: z.preprocess((v) => String(v ?? '').replace(/[\u0000-\u001f<>`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120), z.string().max(120)).catch(''),
});

/** What the AI Chef must return. Text fields are sanitised again server-side before anything is stored. */
export const generatedRecipeSchema = z.object({
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(10).max(500),
  cuisine: z.string().trim().max(40).optional().catch(undefined),
  category: z.preprocess(
    (v) => RECIPE_CATEGORIES.find((c) => c.toLowerCase() === String(v ?? '').toLowerCase().trim()) ?? 'Dinner',
    z.enum(RECIPE_CATEGORIES)
  ),
  difficulty: z.preprocess(
    (v) => RECIPE_DIFFICULTIES.find((c) => c.toLowerCase() === String(v ?? '').toLowerCase().trim()) ?? 'Medium',
    z.enum(RECIPE_DIFFICULTIES)
  ),
  prepTime: z.coerce.number().int().min(0).max(240),
  cookTime: z.coerce.number().int().min(0).max(240),
  servings: z.coerce.number().int().min(1).max(12),
  tags: z.array(z.string().trim().min(2).max(24)).max(8).catch([]),
  ingredients: z.array(z.object({ name: z.string().trim().min(2).max(60), quantity: z.string().trim().min(1).max(40) })).min(3).max(20),
  steps: z.array(z.object({ instruction: z.string().trim().min(5).max(400) })).min(3).max(14),
  tip: z.string().trim().max(240).optional().catch(undefined),
});
export type GeneratedRecipe = z.infer<typeof generatedRecipeSchema>;

/** Cut at a word boundary instead of rejecting: models routinely overshoot a "140 characters" instruction by a few words. */
const clip = (max: number) => (s: string): string => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:-]+$/, '')}…`;
};

const explainItem = z.object({
  id: z.preprocess((v) => (typeof v === 'number' ? String(v) : v), z.string().max(40)),
  text: z.string().trim().min(3).transform(clip(160)),
});

/** One malformed / extra item never costs the whole reply (and a repair round-trip): bad items are dropped, extras trimmed. */
export const explainAiSchema = z.object({
  items: z.preprocess(
    (v) => keepValid(v, explainItem, 6),
    z.array(explainItem).min(1).max(6)
  ),
});
