/**
 * Cost estimation in INR.
 *
 *  - Known food + known grams      cost = pricePer100g * grams / 100                         (estimated: false)
 *  - Known food, no usable weight  assume a typical 30 g portion                              (estimated: true)
 *  - "to taste" / garnish / optional  assume a 3 g sprinkle                                   (estimated: true)
 *  - Unknown food with grams       use a generic fallback price of INR 8 per 100 g            (estimated: true)
 *  - Unknown food, no weight       assume 30 g at the generic price                           (estimated: true)
 * Prices in the catalogue are rough 2025-26 Indian retail averages, so totals are a budgeting aid, not a quote.
 */
import { isVagueQuantity } from './parse';
import type { FoodCategory, FoodItem, ParsedIngredient } from './types';

export const GENERIC_PRICE_PER_100G = 8;
const DEFAULT_PORTION_G = 30;
const SPRINKLE_G = 3;
const round2 = (x: number) => Math.round(x * 100) / 100;

export function estimateCost(ings: ParsedIngredient[]): {
  total: number;
  perItem: { name: string; cost: number; estimated: boolean }[];
  currency: 'INR';
} {
  const perItem: { name: string; cost: number; estimated: boolean }[] = [];
  for (const ing of Array.isArray(ings) ? ings : []) {
    if (!ing || typeof ing !== 'object') continue;
    const name = String(ing.name ?? ing.raw ?? '');
    const price = ing.food ? ing.food.pricePer100g : GENERIC_PRICE_PER_100G;
    const hasGrams = typeof ing.grams === 'number' && Number.isFinite(ing.grams) && ing.grams >= 0;
    let grams: number;
    let estimated: boolean;
    if (hasGrams && ing.food) {
      grams = ing.grams as number;
      estimated = false;
    } else if (hasGrams) {
      grams = ing.grams as number;
      estimated = true;
    } else if (ing.amount === null && isVagueQuantity(String(ing.raw ?? ''))) {
      grams = SPRINKLE_G;
      estimated = true;
    } else {
      grams = DEFAULT_PORTION_G;
      estimated = true;
    }
    perItem.push({ name, cost: round2((price * grams) / 100), estimated });
  }
  const total = round2(perItem.reduce((s, i) => s + i.cost, 0));
  return { total, perItem, currency: 'INR' };
}

// ---------------------------------------------------------------------------------------------------------
// Additive helpers used by the meal planner (the exports above are unchanged)
// ---------------------------------------------------------------------------------------------------------

/**
 * Typical INR per 100 g by food category - used ONLY by `priceGrams` / `costBreakdownByCategory` when a line has
 * no catalogue food but a name hint that reveals its kind ("chicken stock cube", "dragon fruit"). `estimateCost`
 * keeps its flat generic price for unknown foods (its behaviour is pinned by tests/lib/food).
 */
export const FALLBACK_PRICE_PER_100G: Record<FoodCategory, number> = {
  vegetable: 6,
  fruit: 12,
  dairy: 30,
  meat: 55,
  poultry: 26,
  seafood: 60,
  egg: 14,
  grain: 10,
  legume: 12,
  nut_seed: 70,
  spice_herb: 50,
  oil_fat: 30,
  sweetener: 20,
  condiment: 25,
  beverage: 8,
  bakery: 15,
  other: GENERIC_PRICE_PER_100G,
};

const NAME_HINTS: [RegExp, FoodCategory][] = [
  [/\b(chicken|turkey|duck)\b/i, 'poultry'],
  [/\b(mutton|lamb|beef|pork|bacon|sausage)\b/i, 'meat'],
  [/\b(fish|prawn|shrimp|crab|salmon|tuna)\b/i, 'seafood'],
  [/\b(paneer|cheese|curd|yogh?urt|milk|cream|butter|ghee)\b/i, 'dairy'],
  [/\b(dal|lentil|bean|chickpea|chana|rajma|soy|tofu)\b/i, 'legume'],
  [/\b(rice|wheat|flour|atta|oats|pasta|noodle|bread|roti|semolina|rava|poha)\b/i, 'grain'],
  [/\b(almond|cashew|walnut|pistachio|peanut|seed)s?\b/i, 'nut_seed'],
  [/\b(oil|fat)\b/i, 'oil_fat'],
  [/\b(masala|powder|spice|pepper|chil[il]i?|turmeric|cumin|cardamom)\b/i, 'spice_herb'],
  [/\b(sauce|paste|vinegar|pickle|ketchup)\b/i, 'condiment'],
  [/\b(apple|banana|mango|orange|berry|berries|grape|fruit|melon)\b/i, 'fruit'],
  [/\b(onion|tomato|potato|spinach|carrot|cabbage|gourd|vegetable|beans?|peas?|pepper|capsicum)\b/i, 'vegetable'],
];

export function guessCategory(name: string): FoodCategory {
  for (const [re, cat] of NAME_HINTS) if (re.test(name)) return cat;
  return 'other';
}

/**
 * Price of `grams` of a food. Known food -> catalogue price; otherwise the category fallback implied by
 * `nameHint` (flagged `estimated`). Never throws.
 */
export function priceGrams(
  food: FoodItem | null | undefined,
  grams: number,
  nameHint = ''
): { cost: number; estimated: boolean; category: FoodCategory; pricePer100g: number } {
  const g = Number.isFinite(grams) && grams > 0 ? grams : 0;
  if (food) {
    return { cost: round2((food.pricePer100g * g) / 100), estimated: false, category: food.category, pricePer100g: food.pricePer100g };
  }
  const category = guessCategory(nameHint);
  const per100 = FALLBACK_PRICE_PER_100G[category];
  return { cost: round2((per100 * g) / 100), estimated: true, category, pricePer100g: per100 };
}

/** INR per food category for a parsed ingredient list (same per-line pricing as `estimateCost`). */
export function costBreakdownByCategory(ings: ParsedIngredient[]): Partial<Record<FoodCategory, number>> {
  const out: Partial<Record<FoodCategory, number>> = {};
  const list = Array.isArray(ings) ? ings : [];
  const items = estimateCost(list).perItem;
  list.forEach((ing, i) => {
    if (!ing || typeof ing !== 'object') return;
    const cat = ing.food?.category ?? guessCategory(String(ing.name ?? ing.raw ?? ''));
    out[cat] = round2((out[cat] ?? 0) + (items[i]?.cost ?? 0));
  });
  return out;
}
