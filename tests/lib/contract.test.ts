/**
 * Compile-time proof that `@/lib/food` and `@/lib/ai` match the signatures in docs/ARCHITECTURE.md section 7.
 * Every contract export is assigned to a const typed with the EXACT contract signature: `tsc --noEmit` fails if an
 * implementation is not assignable (wrong param type, missing export, wrong return type). The runtime assertions only
 * confirm the exports exist. Additive extras (optional extra params, extra exports) are allowed by design.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type { ZodSchema } from 'zod';
import * as ai from '@/lib/ai';
import * as food from '@/lib/food';
import type { AllergenId, DietId, FoodCategory, FoodItem, Nutrients, ParsedIngredient } from '@/lib/food';

// ---------------------------------------------------------------------------------------------------------------
// Section 7: @/lib/food
// ---------------------------------------------------------------------------------------------------------------
type Loc = 'pantry' | 'fridge' | 'freezer';
const foodContract = {
  FOOD_CATALOG: food.FOOD_CATALOG satisfies FoodItem[],
  findFood: food.findFood satisfies (name: string) => FoodItem | null,
  searchFoods: food.searchFoods satisfies (q: string, limit?: number) => FoodItem[],
  parseQuantity: food.parseQuantity satisfies (q: string) => { amount: number | null; unit: string | null },
  parseIngredientLine: food.parseIngredientLine satisfies (line: string) => ParsedIngredient,
  parseRecipeIngredient: food.parseRecipeIngredient satisfies (name: string, quantity: string) => ParsedIngredient,
  normalizeUnit: food.normalizeUnit satisfies (u: string) => string | null,
  toGrams: food.toGrams satisfies (amount: number, unit: string | null, food?: FoodItem | null) => number | null,
  ZERO_NUTRIENTS: food.ZERO_NUTRIENTS satisfies Nutrients,
  addNutrients: food.addNutrients satisfies (a: Nutrients, b: Nutrients) => Nutrients,
  scaleNutrients: food.scaleNutrients satisfies (n: Nutrients, f: number) => Nutrients,
  DAILY_VALUES: food.DAILY_VALUES satisfies Nutrients,
  computeNutrition: food.computeNutrition satisfies (ings: ParsedIngredient[]) => { total: Nutrients; unknown: string[]; coverage: number },
  detectAllergens: food.detectAllergens satisfies (
    ings: Array<string | ParsedIngredient>
  ) => { allergens: AllergenId[]; hits: { allergen: AllergenId; ingredient: string; reason: string }[] },
  checkDiet: food.checkDiet satisfies (
    ings: Array<string | ParsedIngredient>,
    diet: DietId
  ) => { compliant: boolean; violations: { ingredient: string; reason: string }[] },
  classifyDiets: food.classifyDiets satisfies (ings: Array<string | ParsedIngredient>) => DietId[],
  estimateCost: food.estimateCost satisfies (
    ings: ParsedIngredient[]
  ) => { total: number; perItem: { name: string; cost: number; estimated: boolean }[]; currency: 'INR' },
  getShelfLifeDays: food.getShelfLifeDays satisfies (food: FoodItem | null, location: Loc) => number | null,
  enrichRecipe: food.enrichRecipe satisfies (r: { ingredients: { name: string; quantity: string }[]; servings: number }) => {
    ingredients: { name: string; quantity: string; amount?: number; unit?: string; grams?: number; foodId?: string }[];
    nutrition: { perServing: Nutrients; total: Nutrients; coverage: number; computedAt: Date };
    allergens: AllergenId[];
    dietTags: DietId[];
    estimatedCost: { total: number; perServing: number; currency: 'INR' };
  },
  // additive exports requested by the orchestrator / feature planners
  getFoodById: food.getFoodById satisfies (id: string) => FoodItem | null,
  AISLES: food.AISLES satisfies readonly string[],
  CANONICAL_UNITS: food.CANONICAL_UNITS satisfies readonly string[],
  // later-phase signatures: servings is an optional extra argument (ARCHITECTURE.md section 7b)
  checkDietWithOpts: food.checkDiet satisfies (ings: Array<string | ParsedIngredient>, diet: DietId, opts?: { servings?: number }) => { compliant: boolean },
  classifyWithOpts: food.classifyDiets satisfies (ings: Array<string | ParsedIngredient>, opts?: { servings?: number }) => DietId[],
};

// the category / id unions are exactly the contract's (a typo in a union would fail these assignments)
const categories: FoodCategory[] = [...food.FOOD_CATEGORIES];
const allergenIds: AllergenId[] = [...food.ALLERGEN_IDS];
const dietIds: DietId[] = [...food.DIET_IDS];
type ContractAllergen = 'gluten' | 'crustaceans' | 'eggs' | 'fish' | 'peanuts' | 'soy' | 'milk' | 'tree_nuts' | 'celery' | 'mustard' | 'sesame' | 'sulphites' | 'lupin' | 'molluscs';
type ContractDiet = 'vegetarian' | 'vegan' | 'eggetarian' | 'pescatarian' | 'keto' | 'paleo' | 'gluten_free' | 'dairy_free' | 'jain' | 'low_carb' | 'high_protein';

// ---------------------------------------------------------------------------------------------------------------
// Section 7: @/lib/ai
// ---------------------------------------------------------------------------------------------------------------
type AiTier = 'smart' | 'fast';
type AiJSONContract = <T>(opts: {
  feature: string;
  system: string;
  prompt: string;
  schema: ZodSchema<T>;
  tier?: AiTier;
  temperature?: number;
  maxTokens?: number;
  cache?: { ttlSec: number } | false;
  userId?: string;
}) => Promise<{ data: T; model: string; cached: boolean }>;
type AiTextOpts = {
  feature: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  tier?: AiTier;
  temperature?: number;
  maxTokens?: number;
  userId?: string;
};
const aiContract = {
  isAiConfigured: ai.isAiConfigured satisfies () => boolean,
  aiJSON: ai.aiJSON satisfies AiJSONContract,
  aiText: ai.aiText satisfies (opts: AiTextOpts) => Promise<{ text: string; model: string }>,
  aiStream: ai.aiStream satisfies (opts: AiTextOpts) => Promise<ReadableStream<Uint8Array>>,
  transcribeAudio: ai.transcribeAudio satisfies (file: Blob, opts?: { language?: string }) => Promise<string>,
  scorePromptInjection: ai.scorePromptInjection satisfies (text: string) => Promise<{ score: number; flagged: boolean }>,
};
const tier: AiTier = 'smart' satisfies ai.AiTier;
const unavailable: Error = new ai.AiUnavailableError('x');

/** Never executed - only type-checked: schemas whose input type differs from the output type must compile. */
async function typeChecks() {
  const withDefault = z.object({ a: z.string().default('x'), n: z.coerce.number() });
  const r = await ai.aiJSON({ feature: 'f', system: 's', prompt: 'p', schema: withDefault });
  expectTypeOf(r.data).toEqualTypeOf<{ a: string; n: number }>();
  const transformed = z.string().transform((s) => s.length);
  const t = await ai.aiJSON({ feature: 'f', system: 's', prompt: 'p', schema: transformed, cache: false, tier: 'fast' });
  expectTypeOf(t.data).toEqualTypeOf<number>();
  const plain = await ai.aiJSON({ feature: 'f', system: 's', prompt: 'p', schema: z.object({ ok: z.boolean() }), cache: { ttlSec: 5 } });
  expectTypeOf(plain.data).toEqualTypeOf<{ ok: boolean }>();
  expectTypeOf(plain.cached).toEqualTypeOf<boolean>();
}
void typeChecks;

describe('ARCHITECTURE.md section 7 contract', () => {
  it('@/lib/food exports every contract member', () => {
    for (const [name, value] of Object.entries(foodContract)) expect(value, name).toBeDefined();
    expect(categories).toHaveLength(17);
    expect(allergenIds).toHaveLength(14);
    expect(dietIds).toHaveLength(11);
    const a: ContractAllergen[] = allergenIds;
    const d: ContractDiet[] = dietIds;
    expect(a.length + d.length).toBe(25);
  });

  it('@/lib/ai exports every contract member', () => {
    for (const [name, value] of Object.entries(aiContract)) expect(typeof value, name).toBe('function');
    expect(tier).toBe('smart');
    expect(unavailable).toBeInstanceOf(Error);
    expect(unavailable).toBeInstanceOf(ai.AiUnavailableError);
    expect(unavailable.name).toBe('AiUnavailableError');
  });

  it('exposes the documented extras', () => {
    expect(typeof ai.getAiUsageStats).toBe('function');
    expect(typeof food.getFoodById).toBe('function');
    expect(food.AISLES).toContain('Produce');
    expect(food.CANONICAL_UNITS).toContain('tbsp');
  });
});
