/** zod schemas: API inputs (every route validates) and the AI output contracts. */
import { z } from 'zod';
import { isValidDay, utcDay, addDays } from './dates';
import { MEALS } from '../types';

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;
export const objectId = z.string().regex(OBJECT_ID, 'Invalid id');

/** Real calendar day, not later than tomorrow (UTC) - covers every timezone ahead of UTC - and within ~400 days. */
export const daySchema = z
  .string()
  .refine(isValidDay, { message: 'Use a valid date (YYYY-MM-DD)' })
  .refine((d) => d <= addDays(utcDay(), 1), { message: 'Date is in the future' })
  .refine((d) => d >= addDays(utcDay(), -400), { message: 'Date is too far in the past' });

const servings = z.coerce.number().min(1).max(50);
const recipeCategory = z.enum(['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert', 'Beverage']);

// ------------------------------------------------------------------ analyze

export const analyzeBody = z.object({
  text: z.string().trim().min(2, 'Add at least one ingredient').max(4000, 'Text is too long (max 4000 characters)'),
  servings: servings.default(1),
  category: recipeCategory.optional(),
});

export const enhanceBody = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('text'),
    text: z.string().trim().min(2).max(4000),
    servings: servings.default(1),
    category: recipeCategory.optional(),
  }),
  z.object({ source: z.literal('recipe'), recipeId: objectId, servings: servings.optional() }),
]);

export const recipeQuery = z.object({ servings: servings.optional() });
export const searchQuery = z.object({ q: z.string().trim().min(1).max(60) });

// ------------------------------------------------------------------ calculator / targets

export const calcInputs = z.object({
  sex: z.enum(['male', 'female', 'other']),
  age: z.coerce.number().min(15).max(90),
  heightCm: z.coerce.number().min(120).max(230),
  weightKg: z.coerce.number().min(30).max(250),
  activityLevel: z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active']),
  goal: z.enum(['lose', 'maintain', 'gain', 'muscle']),
  rateKgPerWeek: z.coerce.number().min(0.1).max(1).optional(),
  bmrMethod: z.enum(['mifflin', 'harris', 'katch', 'average']).optional(),
  bodyFatPct: z.coerce.number().min(5).max(60).optional(),
  population: z.enum(['who', 'asian']).optional(),
  dietType: z
    .enum(['none', 'vegetarian', 'vegan', 'eggetarian', 'pescatarian', 'keto', 'paleo', 'gluten_free', 'dairy_free', 'jain', 'low_carb', 'high_protein'])
    .optional(),
  targetWeightKg: z.coerce.number().min(30).max(250).optional(),
});

export const targetsPut = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('calculate'), inputs: calcInputs, saveBiometrics: z.boolean().default(false) }),
  z.object({
    mode: z.literal('manual'),
    dailyCalorieTarget: z.coerce.number().min(800).max(6000),
    macroTargets: z.object({
      proteinG: z.coerce.number().min(0).max(1000),
      carbsG: z.coerce.number().min(0).max(1000),
      fatG: z.coerce.number().min(0).max(1000),
    }),
  }),
]);

// ------------------------------------------------------------------ log

export const mealSchema = z.enum(MEALS);
const portionServings = z.coerce.number().min(0.25).max(20);

const customNutrients = z.object({
  calories: z.coerce.number().min(0).max(5000),
  protein: z.coerce.number().min(0).max(1000).default(0),
  carbs: z.coerce.number().min(0).max(1000).default(0),
  fat: z.coerce.number().min(0).max(1000).default(0),
  fiber: z.coerce.number().min(0).max(1000).default(0),
  sugar: z.coerce.number().min(0).max(1000).default(0),
  sodium: z.coerce.number().min(0).max(50000).default(0),
  saturatedFat: z.coerce.number().min(0).max(1000).default(0),
  cholesterol: z.coerce.number().min(0).max(5000).default(0),
});

export const logCreate = z.discriminatedUnion('source', [
  z.object({ source: z.literal('recipe'), date: daySchema, meal: mealSchema, recipeId: objectId, servings: portionServings.default(1) }),
  z.object({ source: z.literal('food'), date: daySchema, meal: mealSchema, foodId: z.string().trim().min(1).max(60), grams: z.coerce.number().min(1).max(5000) }),
  z.object({
    source: z.literal('custom'),
    date: daySchema,
    meal: mealSchema,
    name: z.string().trim().min(1).max(100),
    servings: portionServings.default(1),
    nutrients: customNutrients,
  }),
]);

export const logPatch = z
  .object({ amount: z.coerce.number().min(0.25).max(5000).optional(), meal: mealSchema.optional() })
  .refine((v) => v.amount !== undefined || v.meal !== undefined, { message: 'Nothing to update' });

export const dayQuery = z.object({ date: daySchema });
export const rangeQuery = z.object({ days: z.enum(['7', '30', '90']).default('7'), end: daySchema });
export const coachQuery = z.object({ end: daySchema });

// ------------------------------------------------------------------ AI outputs

// numeric strings ("12.5") are accepted: models sometimes quote numbers, and one quoted value must not sink the whole reply
const num = z.preprocess((v) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : v), z.number().finite());

export const estimateOutput = z.object({
  items: z
    .array(
      z.object({
        i: z.number().int().min(0).max(200),
        name: z.string().max(80),
        grams: num,
        per100g: z.object({
          calories: num,
          protein: num,
          carbs: num,
          fat: num,
          fiber: num,
          sugar: num,
          sodium: num,
          saturatedFat: num,
          cholesterol: num,
        }),
        confidence: z.enum(['high', 'medium', 'low']),
      })
    )
    .max(12),
});

export const coachOutput = z.object({
  headline: z.string().min(3).max(120),
  paragraph: z.string().min(10).max(500),
  tips: z.array(z.string().min(3).max(200)).min(1).max(4),
});
