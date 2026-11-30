import type { FoodItem } from '@/lib/food/types';
import { defaultEnv } from '@/features/shopping-list/lib/defaultEnv';
import type { EngineEnv, Requirement } from '@/features/shopping-list/lib/types';

const ZERO = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };

/** A minimal, self-contained FoodItem so engine tests never depend on catalogue numbers. */
export function mkFood(over: Partial<FoodItem> & Pick<FoodItem, 'id' | 'name'>): FoodItem {
  return {
    aliases: [],
    category: 'other',
    per100g: { ...ZERO },
    allergens: [],
    isAnimal: false,
    isMeat: false,
    isSeafood: false,
    isEgg: false,
    isDairy: false,
    isRootVegetable: false,
    containsGluten: false,
    pricePer100g: 10,
    shelfLifeDays: { pantry: 30 },
    storageTip: '',
    aisle: 'Other',
    co2KgPerKg: 1,
    ...over,
  };
}

export const FIXTURE_FOODS: FoodItem[] = [
  mkFood({ id: 'onion', name: 'Onion', aliases: ['onions'], category: 'vegetable', aisle: 'Produce', pricePer100g: 4, gramsPerUnit: { piece: 110, cup: 160 }, shelfLifeDays: { pantry: 30, fridge: 60 } }),
  mkFood({ id: 'milk', name: 'Milk', category: 'dairy', aisle: 'Dairy & Eggs', pricePer100g: 6, densityGPerMl: 1.03, isDairy: true, shelfLifeDays: { fridge: 5 } }),
  mkFood({ id: 'egg', name: 'Egg', aliases: ['eggs'], category: 'egg', aisle: 'Dairy & Eggs', pricePer100g: 14, gramsPerUnit: { piece: 50 }, isEgg: true, shelfLifeDays: { fridge: 21 } }),
  mkFood({ id: 'vegetable_oil', name: 'Vegetable Oil', aliases: ['oil'], category: 'oil_fat', aisle: 'Oils & Condiments', pricePer100g: 15, densityGPerMl: 0.92 }),
  mkFood({ id: 'rice', name: 'Basmati Rice', aliases: ['rice'], category: 'grain', aisle: 'Grains & Pulses', pricePer100g: 12, shelfLifeDays: { pantry: 365 } }),
  mkFood({ id: 'paneer', name: 'Paneer', category: 'dairy', aisle: 'Dairy & Eggs', pricePer100g: 35, isDairy: true, shelfLifeDays: { fridge: 7 } }),
  mkFood({ id: 'cumin', name: 'Cumin (Jeera)', aliases: ['jeera'], category: 'spice_herb', aisle: 'Spices & Masalas', pricePer100g: 60, shelfLifeDays: { pantry: 365 } }),
  mkFood({ id: 'yogurt', name: 'Yogurt (Curd)', aliases: ['curd'], category: 'dairy', aisle: 'Dairy & Eggs', pricePer100g: 8, isDairy: true, shelfLifeDays: { fridge: 7 } }),
  mkFood({ id: 'greek_yogurt', name: 'Greek Yogurt', category: 'dairy', aisle: 'Dairy & Eggs', pricePer100g: 14, isDairy: true, shelfLifeDays: { fridge: 7 } }),
  mkFood({ id: 'olive_oil', name: 'Olive Oil', category: 'oil_fat', aisle: 'Oils & Condiments', pricePer100g: 60, densityGPerMl: 0.91 }),
  mkFood({ id: 'sesame_oil', name: 'Sesame Oil', category: 'oil_fat', aisle: 'Oils & Condiments', pricePer100g: 45, densityGPerMl: 0.92 }),
  mkFood({ id: 'tomato', name: 'Tomato', aliases: ['tomatoes'], category: 'vegetable', aisle: 'Produce', pricePer100g: 4, gramsPerUnit: { piece: 120 }, shelfLifeDays: { fridge: 10 } }),
  mkFood({ id: 'banana', name: 'Banana', category: 'fruit', aisle: 'Produce', pricePer100g: 6, gramsPerUnit: { piece: 120 }, shelfLifeDays: { pantry: 5 } }),
  mkFood({ id: 'salt', name: 'Salt', category: 'spice_herb', aisle: 'Spices & Masalas', pricePer100g: 2, shelfLifeDays: { pantry: 1000 } }),
];

const BY_ID = new Map(FIXTURE_FOODS.map((f) => [f.id, f]));
const norm = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();

/** Real parsers, fixture foods + fixture prices (1 g costs pricePer100g / 100). */
export const fixtureEnv: EngineEnv = {
  ...defaultEnv,
  findFood: (name) => {
    const n = norm(name);
    return FIXTURE_FOODS.find((f) => norm(f.name) === n || f.aliases.some((a) => norm(a) === n)) ?? null;
  },
  getFoodById: (id) => BY_ID.get(id) ?? null,
  unitPrice: (food, grams) => ({ cost: Math.round(((food?.pricePer100g ?? 8) * grams) / 100 * 100) / 100, estimated: !food }),
  shelfLifeDays: (food, loc) => food?.shelfLifeDays?.[loc] ?? null,
};

export function req(over: Partial<Requirement> & Pick<Requirement, 'key' | 'unit' | 'gross'>): Requirement {
  const food = BY_ID.get(over.key.split('|')[0]);
  return {
    name: food?.name ?? over.key,
    foodId: food?.id,
    sources: [{ recipe: 'r1', title: 'Dish', qty: over.gross }],
    prep: [],
    optional: false,
    unquantified: false,
    estimated: false,
    ...over,
  };
}
