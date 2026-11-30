import { z } from 'zod';
import { objectIdSchema } from '@/lib/api';

/** Free text: trimmed, bounded, control characters stripped. */
const text = (max: number) =>
  z
    .string()
    .transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1).max(max));

const name = text(80);
const budget = z.coerce.number().min(0).max(1_000_000);

export const listStatusSchema = z.enum(['active', 'completed', 'archived']);

export const listQuerySchema = z.object({
  status: z.enum(['active', 'completed', 'archived', 'all']).default('active'),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

export const createListSchema = z.object({ name, budget: budget.optional() }).strict();

/**
 * Body of POST /generate (ARCHITECTURE 8b). Deliberately NOT .strict(): callers (meal planner, pantry) may send
 * harmless extra keys. Unknown keys are stripped; every stored field is derived server-side.
 */
export const generateSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('meal_plan'),
    mealPlanId: objectIdSchema,
    name: name.optional(),
    budget: budget.optional(),
    applyPantry: z.boolean().default(true),
  }),
  z.object({
    source: z.literal('recipes'),
    recipeIds: z.array(objectIdSchema).min(1).max(20),
    servings: z.record(objectIdSchema, z.coerce.number().min(0.5).max(100)).optional(),
    name: name.optional(),
    budget: budget.optional(),
    applyPantry: z.boolean().default(true),
  }),
]);
export type GenerateInput = z.infer<typeof generateSchema>;

export const sourcesQuerySchema = z.object({ q: z.string().trim().max(60).optional() });

export const patchListSchema = z
  .object({
    name: name.optional(),
    budget: budget.nullable().optional(),
    status: listStatusSchema.optional(),
    actualTotal: budget.nullable().optional(),
  })
  .strict();

export const duplicateSchema = z.object({ name: name.optional(), uncheckAll: z.boolean().default(true) }).strict();

export const addItemSchema = z.union([
  z.object({ text: text(120) }).strict(),
  z
    .object({
      name,
      quantity: z.coerce.number().positive().max(1_000_000).optional(),
      unit: z.enum(['g', 'kg', 'ml', 'l', 'piece']).optional(),
      notes: text(200).optional(),
      addedBy: z.enum(['user', 'ai']).default('user'),
    })
    .strict(),
]);

export const bulkItemsSchema = z
  .object({
    op: z.enum(['check', 'uncheck']),
    itemIds: z.array(objectIdSchema).max(300).optional(),
    aisle: z.string().trim().max(40).optional(),
    all: z.boolean().optional(),
  })
  .strict();

export const patchItemSchema = z
  .object({
    checked: z.boolean().optional(),
    notes: text(200).nullable().optional(),
    quantity: z.coerce.number().positive().max(1_000_000).optional(),
    storeIngredient: objectIdSchema.nullable().optional(),
  })
  .strict();

export const addRecipesSchema = z.object({
  recipeIds: z.array(objectIdSchema).min(1).max(20),
  servings: z.record(objectIdSchema, z.coerce.number().min(0.5).max(100)).optional(),
});

export const suggestionsBodySchema = z.object({ refresh: z.boolean().optional() });

export const completeSchema = z
  .object({
    moveToPantry: z.boolean().default(false),
    actualTotal: budget.optional(),
    itemIds: z.array(objectIdSchema).max(300).optional(),
    locations: z.record(objectIdSchema, z.enum(['pantry', 'fridge', 'freezer'])).optional(),
  })
  .strict();
