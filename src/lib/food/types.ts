/**
 * Food knowledge base - shared types.
 *
 * `src/lib/food/**` is isomorphic: it is imported by server code AND by client components (recipe card
 * badges, nutrition widgets). It must therefore stay free of Node-only APIs (no `mongoose`, no `node:*`
 * imports, no `process.env`). Everything here is pure data + pure functions.
 *
 * Units: weights in grams, volumes in millilitres, money in INR, sodium/cholesterol in mg.
 */

export const ALLERGEN_IDS = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soy',
  'milk',
  'tree_nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const;
export type AllergenId = (typeof ALLERGEN_IDS)[number];

export const DIET_IDS = [
  'vegetarian',
  'vegan',
  'eggetarian',
  'pescatarian',
  'keto',
  'paleo',
  'gluten_free',
  'dairy_free',
  'jain',
  'low_carb',
  'high_protein',
] as const;
export type DietId = (typeof DIET_IDS)[number];

export const FOOD_CATEGORIES = [
  'vegetable',
  'fruit',
  'dairy',
  'meat',
  'poultry',
  'seafood',
  'egg',
  'grain',
  'legume',
  'nut_seed',
  'spice_herb',
  'oil_fat',
  'sweetener',
  'condiment',
  'beverage',
  'bakery',
  'other',
] as const;
export type FoodCategory = (typeof FOOD_CATEGORIES)[number];

/**
 * Fixed aisle vocabulary used in `FoodItem.aisle`, in typical store-walk order. Shopping lists group and
 * sort by this order. Every catalog item's aisle is one of these (enforced by the catalog integrity test).
 */
export const AISLES = [
  'Produce',
  'Dairy & Eggs',
  'Meat & Seafood',
  'Bakery',
  'Grains & Pulses',
  'Spices & Masalas',
  'Oils & Condiments',
  'Snacks & Beverages',
  'Frozen',
  'Other',
] as const satisfies readonly string[];
export type Aisle = (typeof AISLES)[number];

/** Nutrient amounts. Everything in grams except sodium & cholesterol (mg) and calories (kcal). */
export interface Nutrients {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  /** mg */
  sodium: number;
  saturatedFat: number;
  /** mg */
  cholesterol: number;
}

export interface FoodItem {
  id: string;
  name: string;
  aliases: string[];
  category: FoodCategory;
  /** Nutrition per 100 g of the food as normally measured in recipes (raw unless the name says "cooked"). */
  per100g: Nutrients;
  allergens: AllergenId[];
  isAnimal: boolean;
  isMeat: boolean;
  isSeafood: boolean;
  isEgg: boolean;
  isDairy: boolean;
  /** Jain diets avoid root vegetables (onion, garlic, potato, ginger ...). */
  isRootVegetable: boolean;
  containsGluten: boolean;
  /** INR per 100 g (or per 100 ml for liquids, treating 1 ml ~ 1 g unless densityGPerMl says otherwise). */
  pricePer100g: number;
  gramsPerUnit?: Partial<Record<'piece' | 'cup' | 'tbsp' | 'tsp' | 'clove' | 'slice' | 'pinch' | 'bunch', number>>;
  /** g per ml, used to convert volume units when gramsPerUnit has no direct entry. */
  densityGPerMl?: number;
  shelfLifeDays: { pantry?: number; fridge?: number; freezer?: number };
  storageTip: string;
  /** One of {@link AISLES}. */
  aisle: string;
  /** kg CO2-equivalent per kg of food (Poore & Nemecek 2018 / Our World in Data style averages). */
  co2KgPerKg: number;
}

export interface ParsedIngredient {
  raw: string;
  name: string;
  amount: number | null;
  unit: string | null;
  grams: number | null;
  food: FoodItem | null;
  preparation?: string;
}
