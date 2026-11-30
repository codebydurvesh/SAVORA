/** zod schemas shared by the API routes (and reusable in tests). Server + client safe. */
import { z } from 'zod';
import { ALLERGEN_IDS, DIET_IDS, type AllergenId } from '@/lib/food';
import { CONTEXTS, GOAL_IDS, REASONS } from '../types';
import { INGREDIENT_TEXT_RE } from './text';

export const ingredientText = z
  .string({ required_error: 'ingredient is required' })
  .trim()
  .min(1, 'ingredient is required')
  .max(80, 'ingredient is too long (max 80 characters)')
  .regex(INGREDIENT_TEXT_RE, 'Use letters, numbers and common punctuation only');

/** Shorter text for AI prompts (injection surface). */
export const aiIngredientText = z
  .string({ required_error: 'ingredient is required' })
  .trim()
  .min(2, 'ingredient is too short')
  .max(60, 'ingredient is too long (max 60 characters)')
  .regex(INGREDIENT_TEXT_RE, 'Use letters, numbers and common punctuation only');

export const contextEnum = z.enum(CONTEXTS);
export const reasonEnum = z.enum(REASONS);
export const goalEnum = z.enum(GOAL_IDS);
export const dietEnum = z.enum(DIET_IDS);
export const allergenEnum = z.enum(ALLERGEN_IDS);

/** "milk,eggs" -> ['milk','eggs'] (validated). */
export const allergenCsv = z
  .string()
  .max(200)
  .transform((s, ctx) => {
    const list = s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const bad = list.filter((a) => !(ALLERGEN_IDS as readonly string[]).includes(a));
    if (bad.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown allergen: ${bad[0]}` });
      return z.NEVER;
    }
    return [...new Set(list)] as AllergenId[];
  });

const flag = z
  .enum(['0', '1', 'true', 'false'])
  .transform((v) => v === '1' || v === 'true');

export const suggestQuerySchema = z.object({
  ingredient: ingredientText,
  recipeId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid recipe id').optional(),
  context: contextEnum.optional(),
  reason: reasonEnum.default('any'),
  limit: z.coerce.number().int().min(1).max(12).default(8),
  qty: z.string().trim().max(40).optional(),
  hops: z.coerce.number().int().min(1).max(2).default(2),
  allergens: allergenCsv.optional(),
  diet: dietEnum.optional(),
  useProfile: flag.default('1'),
});

export const recipeQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(8).default(5),
  useProfile: flag.default('1'),
});

export const transformBodySchema = z
  .object({
    recipeId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid recipe id'),
    goals: z.array(goalEnum).max(3).default([]),
    picks: z
      .array(z.object({ index: z.number().int().min(0).max(200), substituteId: z.string().trim().min(1).max(60) }))
      .max(40)
      .default([]),
    calorieTargetPct: z.number().min(5).max(40).optional(),
    useProfile: z.boolean().default(true),
    rewriteSteps: z.boolean().default(true),
  })
  .refine((v) => v.goals.length > 0 || v.picks.length > 0, { message: 'Choose at least one goal or pick a swap' });

export const feedbackBodySchema = z.object({
  from: z.string().trim().min(1).max(60),
  to: z.string().trim().min(1).max(60),
  vote: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
  context: z.enum(['baking', 'cooking', 'raw', 'frying', 'any']).default('any'),
});

export const aiBodySchema = z.object({
  ingredient: aiIngredientText,
  context: contextEnum.optional(),
  reason: reasonEnum.default('any'),
  qty: z.string().trim().max(40).optional(),
  allergens: z.array(allergenEnum).max(14).default([]),
  diet: dietEnum.optional(),
  useProfile: z.boolean().default(true),
});

export const explainBodySchema = z.object({
  swaps: z
    .array(
      z.object({
        from: aiIngredientText,
        to: aiIngredientText,
        context: contextEnum.optional(),
      })
    )
    .min(1)
    .max(8),
});

export const suggestAutocompleteSchema = z.object({
  q: z.string().trim().min(1).max(40).regex(INGREDIENT_TEXT_RE, 'Invalid search text'),
});
