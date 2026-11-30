/** zod schemas shared by the API routes and the browser forms. CLIENT-SAFE (no food catalogue, no DB). */
import { z } from 'zod';
import { keepValid } from '@/lib/ai/json';
import {
  MAX_BATCH,
  MAX_PARSE_CHARS,
  PANTRY_LOCATIONS,
  PANTRY_SOURCES,
  PANTRY_UNITS,
  WASTE_REASON_IDS,
} from './data/constants';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid id');
const nameField = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Name is required').max(60, 'Name is too long (max 60)'));
const isoDate = z.coerce.date().refine((d) => !Number.isNaN(d.getTime()), 'Invalid date');
const boolish = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean());

export const createItemSchema = z
  .object({
    name: nameField,
    quantity: z.coerce.number().gt(0, 'Quantity must be positive').max(1_000_000),
    unit: z.enum(PANTRY_UNITS),
    location: z.enum(PANTRY_LOCATIONS).optional(),
    category: z.string().trim().max(40).optional(),
    purchasedAt: isoDate.optional(),
    expiresAt: isoDate.optional(),
    opened: z.boolean().optional(),
    cooked: z.boolean().optional(),
    price: z.coerce.number().min(0).max(1_000_000).optional(),
    notes: z.string().trim().max(200).optional(),
    source: z.enum(PANTRY_SOURCES).optional(),
    unitGrams: z.coerce.number().gt(0).max(100_000).optional(),
  })
  .strict();
export type CreateItemInput = z.infer<typeof createItemSchema>;

export const createItemsBody = z.object({ items: z.array(createItemSchema).min(1).max(MAX_BATCH) }).strict();

export const updateItemSchema = z
  .object({
    name: nameField,
    quantity: z.coerce.number().gt(0).max(1_000_000),
    unit: z.enum(PANTRY_UNITS),
    location: z.enum(PANTRY_LOCATIONS),
    category: z.string().trim().max(40),
    opened: z.boolean(),
    expiresAt: isoDate,
    price: z.coerce.number().min(0).max(1_000_000).nullable(),
    notes: z.string().trim().max(200).nullable(),
  })
  .partial()
  .strict()
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const resolveBody = z
  .object({
    outcome: z.enum(['consumed', 'wasted', 'donated']),
    quantity: z.coerce.number().gt(0).max(1_000_000).optional(),
    reason: z.enum(WASTE_REASON_IDS).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .strict()
  .refine((b) => b.outcome !== 'wasted' || !!b.reason, { message: 'Tell us why it was wasted', path: ['reason'] });
export type ResolveInput = z.infer<typeof resolveBody>;

export const listQuery = z.object({
  status: z.enum(['active', 'consumed', 'wasted', 'donated', 'all']).default('active'),
  location: z.enum(PANTRY_LOCATIONS).optional(),
  category: z.string().trim().max(40).optional(),
  q: z.string().trim().max(60).optional(),
  sort: z.enum(['expiry', 'name', 'added', 'freshness']).default('expiry'),
  expiringWithinDays: z.coerce.number().int().min(0).max(60).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(500),
});
export type ListQuery = z.infer<typeof listQuery>;

export const parseBodySchema = z
  .object({
    text: z.string().trim().min(1, 'Type what you bought').max(MAX_PARSE_CHARS, `Keep it under ${MAX_PARSE_CHARS} characters`),
    useAi: z.boolean().default(true),
  })
  .strict();

export const predictQuery = z.object({
  name: z.string().trim().min(1).max(60),
  location: z.enum(PANTRY_LOCATIONS).optional(),
  opened: boolish.optional(),
  cooked: boolish.optional(),
  purchasedAt: isoDate.optional(),
});

export const useItUpQuery = z.object({
  limit: z.coerce.number().int().min(1).max(24).default(12),
  maxMissing: z.coerce.number().int().min(0).max(6).default(3),
  assumeStaples: boolish.default(true),
  respectProfile: boolish.default(true),
});

export const chefBody = z
  .object({
    itemIds: z.array(objectId).max(8).optional(),
    extra: z.string().trim().max(200).optional(),
    servings: z.coerce.number().int().min(1).max(8).default(2),
    maxMinutes: z.coerce.number().int().min(10).max(180).optional(),
    variant: z.coerce.number().int().min(0).max(9).default(0),
    forceRules: z.boolean().default(false),
  })
  .strict();

export const cookBody = z
  .object({
    recipeId: objectId,
    servings: z.coerce.number().int().min(1).max(24).optional(),
    dryRun: z.boolean().default(false),
  })
  .strict();

export const analyticsQuery = z.object({ weeks: z.coerce.number().int().min(4).max(26).default(8) });

const AI_UNITS = ['g', 'kg', 'ml', 'l', 'piece', 'bunch', 'pack', 'dozen'] as const;
const UNIT_WORDS: Record<(typeof AI_UNITS)[number], string> = {
  g: 'g gm gms gram grams',
  kg: 'kg kgs kilo kilos kilogram kilograms',
  ml: 'ml mls millilitre millilitres milliliter milliliters',
  l: 'l lt ltr litre litres liter liters',
  piece: 'piece pieces pc pcs no nos unit units item items whole',
  bunch: 'bunch bunches',
  pack: 'pack packs packet packets pkt box boxes sachet sachets bag bags bottle bottles tin tins can cans jar jars carton cartons',
  dozen: 'dozen dozens doz',
};
const UNIT_LOOKUP = new Map<string, (typeof AI_UNITS)[number]>(
  (Object.entries(UNIT_WORDS) as [(typeof AI_UNITS)[number], string][]).flatMap(([unit, words]) => words.split(' ').map((w) => [w, unit] as const))
);
const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

/**
 * AI output for quick-add (call 1). Tolerant on purpose: models say "pcs" / "packet" / null / "2" / "true", and one such value
 * must not discard the whole reply. Unknown units / locations become "not given", a missing quantity becomes 1, bad rows are dropped.
 */
const aiParseItem = z.object({
  name: z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, 60) : v), z.string().min(1).max(60)),
  quantity: z.preprocess((v) => {
    const n = asNumber(v);
    return n !== undefined && n > 0 ? Math.min(n, 100_000) : 1;
  }, z.number().gt(0).max(100_000)),
  unit: z.preprocess((v) => (typeof v === 'string' ? UNIT_LOOKUP.get(v.trim().toLowerCase().replace(/\.$/, '')) : undefined), z.enum(AI_UNITS).optional()).optional(),
  location: z
    .preprocess((v) => (typeof v === 'string' && (PANTRY_LOCATIONS as readonly string[]).includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : undefined), z.enum(PANTRY_LOCATIONS).optional())
    .optional(),
  opened: z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : typeof v === 'boolean' ? v : undefined), z.boolean().optional()).optional(),
  daysUntilExpiry: z.preprocess((v) => {
    const n = asNumber(v);
    return n === undefined ? undefined : Math.min(1095, Math.max(0, Math.round(n)));
  }, z.number().int().min(0).max(1095).optional()).optional(),
});
export const aiParseSchema = z.object({
  items: z.preprocess((v) => keepValid(v, aiParseItem, 40), z.array(aiParseItem).max(40)),
});

/** AI output for the Leftover Chef (call 2). */
export const chefRecipeSchema = z.object({
  title: z.string().min(1).max(80),
  description: z.string().max(300).default(''),
  servings: z.coerce.number().int().min(1).max(8).default(2),
  prepTime: z.coerce.number().min(0).max(240).default(10),
  cookTime: z.coerce.number().min(0).max(480).default(20),
  ingredients: z
    .array(z.object({ name: z.string().min(1).max(60), quantity: z.string().max(40).default(''), fromPantry: z.boolean().default(false) }))
    .min(1)
    .max(14),
  steps: z.array(z.string().min(1).max(400)).min(1).max(12),
  tip: z.string().max(300).optional(),
});
