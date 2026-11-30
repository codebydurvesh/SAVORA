import { z } from 'zod';
import { ALLERGEN_IDS, DIET_IDS } from '@/lib/food';
import { objectIdSchema } from '@/lib/api';
import { PLANNER_DIET_IDS, SLOT_ORDER } from './config';

export const slotSchema = z.enum(SLOT_ORDER);
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()), 'Invalid date');

const noControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);
const text = (max: number, min = 0) => z.string().trim().min(min).max(max).refine(noControl, 'Invalid characters');

export const targetsSchema = z.object({
  calories: z.number().min(800).max(5000),
  protein: z.number().min(10).max(400),
  carbs: z.number().min(0).max(800),
  fat: z.number().min(10).max(300),
});

export const constraintsSchema = z.object({
  dietType: z.enum([...DIET_IDS, 'none']).optional(),
  allergens: z.array(z.enum(ALLERGEN_IDS)).max(14).optional(),
  dislikes: z.array(z.string().trim().min(1).max(30).refine(noControl, 'Invalid characters')).max(10).optional(),
  maxCookMinutes: z.number().int().min(10).max(180).optional(),
});

const settingsPatch = z.object({
  householdSize: z.number().int().min(1).max(12).optional(),
  slots: z.array(slotSchema).min(1).max(4).optional(),
  priority: z.enum(['savings', 'balanced', 'nutrition']).optional(),
  usePantry: z.boolean().optional(),
  fastDays: z.array(z.number().int().min(0).max(6)).max(3).optional(),
  constraints: constraintsSchema.optional(),
  mode: z.enum(['optimizer', 'ai']).optional(),
  theme: text(80).optional(),
});

export const GenerateSchema = z.object({
  name: text(80).optional(),
  weekStart: dateSchema.optional(),
  dietType: z.enum(PLANNER_DIET_IDS).default('Balanced'),
  budget: z.number().min(200).max(200_000).optional(),
  householdSize: z.number().int().min(1).max(12).optional(),
  targets: targetsSchema.optional(),
  slots: z.array(slotSchema).min(1).max(4).optional(),
  constraints: constraintsSchema.optional(),
  priority: z.enum(['savings', 'balanced', 'nutrition']).default('balanced'),
  usePantry: z.boolean().default(true),
  fastDays: z.array(z.number().int().min(0).max(6)).max(3).optional(),
  mode: z.enum(['optimizer', 'ai']).default('optimizer'),
  theme: text(80).optional(),
  seedNonce: z.number().int().min(0).max(1_000_000).optional(),
  dryRun: z.boolean().optional(),
  iterations: z.number().int().min(500).max(40_000).optional(),
});
export type GenerateBody = z.infer<typeof GenerateSchema>;

export const CreatePlanSchema = z.object({
  name: text(80).optional(),
  weekStart: dateSchema,
  dietType: z.enum(PLANNER_DIET_IDS).default('Balanced'),
  budget: z.number().min(200).max(200_000).default(3000),
  householdSize: z.number().int().min(1).max(12).default(1),
  targets: targetsSchema.optional(),
});

export const PatchPlanSchema = z
  .object({
    name: text(80, 1).optional(),
    status: z.enum(['draft', 'active', 'archived']).optional(),
    budget: z.object({ weekly: z.number().min(200).max(200_000) }).optional(),
    targets: targetsSchema.optional(),
    settings: settingsPatch.optional(),
  })
  .strict();

export const ListQuerySchema = z.object({
  status: z.enum(['draft', 'active', 'archived']).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const mealKey = { dayIndex: z.number().int().min(0).max(6), slot: slotSchema };
export const MealPatchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('set'), ...mealKey, recipeId: objectIdSchema, portion: z.number().min(0.25).max(3).optional(), locked: z.boolean().optional() }),
  z.object({ action: z.literal('clear'), ...mealKey }),
  z.object({ action: z.literal('lock'), ...mealKey }),
  z.object({ action: z.literal('unlock'), ...mealKey }),
  z.object({ action: z.literal('portion'), ...mealKey, portion: z.number().min(0.25).max(3) }),
  z.object({ action: z.literal('custom'), ...mealKey, customTitle: text(60, 1) }),
]);

export const AddMealSchema = z.object({
  dayIndex: z.number().int().min(0).max(6),
  slot: slotSchema,
  recipeId: objectIdSchema,
  servings: z.number().min(0.5).max(24).optional(),
  locked: z.boolean().optional(),
});

export const AltQuerySchema = z.object({
  dayIndex: z.coerce.number().int().min(0).max(6),
  slot: slotSchema,
  limit: z.coerce.number().int().min(1).max(12).default(8),
});

export const ReoptimizeSchema = z.object({
  scope: z.enum(['unlocked', 'day', 'meal']).default('unlocked'),
  dayIndex: z.number().int().min(0).max(6).optional(),
  slot: slotSchema.optional(),
  dietType: z.enum(PLANNER_DIET_IDS).optional(),
  budget: z.number().min(200).max(200_000).optional(),
  targets: targetsSchema.optional(),
  settings: settingsPatch.optional(),
  seedNonce: z.number().int().min(0).max(1_000_000).optional(),
  iterations: z.number().int().min(500).max(40_000).optional(),
});
export type ReoptimizeBody = z.infer<typeof ReoptimizeSchema>;
