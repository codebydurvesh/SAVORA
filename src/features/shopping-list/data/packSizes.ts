import type { FoodCategory, FoodItem } from '@/lib/food/types';
import type { BaseUnit } from '../lib/types';

/**
 * Purchasable pack sizes, in the food's base unit (g, ml or piece). Matching order: name rules, then category,
 * then a loose (sold by weight) default. `loose` goods round up to a small step instead of fixed packs.
 */
export interface PackSpec {
  sizes: number[];
  loose: boolean;
  step?: number;
}

interface Rule {
  re: RegExp;
  sizes: number[];
}

const NAME_RULES: Rule[] = [
  { re: /\b(coconut milk|tomato puree|tomato paste|canned|tinned)\b/i, sizes: [200, 400] },
  { re: /\begg(s)?\b/i, sizes: [6, 12, 30] },
  { re: /\b(buttermilk)\b/i, sizes: [200, 500, 1000] },
  { re: /\bmilk\b/i, sizes: [500, 1000] },
  { re: /\b(cream)\b/i, sizes: [200] },
  { re: /\b(paneer|tofu)\b/i, sizes: [200, 500] },
  { re: /\b(butter|margarine)\b/i, sizes: [100, 200, 500] },
  { re: /\bghee\b/i, sizes: [200, 500, 1000] },
  { re: /\b(yogurt|yoghurt|curd|dahi)\b/i, sizes: [200, 400, 1000] },
  { re: /\b(cheese|mozzarella|parmesan|feta|cheddar)\b/i, sizes: [200] },
  { re: /\boil\b/i, sizes: [200, 500, 1000] },
  { re: /\b(vinegar|sauce|ketchup|broth|stock|wine|juice|syrup)\b/i, sizes: [200, 500] },
  { re: /\b(sugar|jaggery)\b/i, sizes: [500, 1000, 5000] },
  { re: /\bsalt\b/i, sizes: [500, 1000] },
  { re: /\b(pasta|spaghetti|noodles?|vermicelli|macaroni|penne)\b/i, sizes: [200, 500] },
  { re: /\b(oats|cornflakes|poha|semolina|suji|rava)\b/i, sizes: [500, 1000] },
  { re: /\b(bread|bun|pav|loaf)\b/i, sizes: [400] },
];

const CATEGORY_SIZES: Partial<Record<FoodCategory, number[]>> = {
  grain: [500, 1000, 5000],
  legume: [500, 1000, 5000],
  sweetener: [500, 1000],
  nut_seed: [100, 250, 500],
  condiment: [200, 500],
  oil_fat: [200, 500, 1000],
  beverage: [200, 500, 1000],
  dairy: [200, 500],
  bakery: [400],
};

const LOOSE_CATEGORIES = new Set<FoodCategory>(['vegetable', 'fruit', 'meat', 'poultry', 'seafood']);

/** Loose goods round up to 50 g / ml below 500, 100 up to 2 kg, then 250 (a piece for count items). */
export function looseStep(need: number, unit: BaseUnit): number {
  if (unit === 'piece') return 1;
  if (need < 500) return 50;
  if (need < 2000) return 100;
  return 250;
}

export function packSpecFor(food: FoodItem | null, unit: BaseUnit, need: number): PackSpec {
  if (!food) return { sizes: [], loose: true, step: looseStep(need, unit) };
  const text = `${food.id.replace(/_/g, ' ')} ${food.name}`;
  for (const rule of NAME_RULES) {
    if (rule.re.test(text)) {
      // an egg is only sold in pieces, a litre of milk in ml: keep rules in the food's own base unit
      if (unit === 'piece' && !/\begg/i.test(text)) break;
      return { sizes: rule.sizes, loose: false };
    }
  }
  if (food.category === 'spice_herb') {
    const dried = (food.shelfLifeDays?.pantry ?? 0) >= 60;
    return dried ? { sizes: [50, 100, 200], loose: false } : { sizes: [], loose: true, step: looseStep(need, unit) };
  }
  if (LOOSE_CATEGORIES.has(food.category) || unit === 'piece') return { sizes: [], loose: true, step: looseStep(need, unit) };
  const sizes = CATEGORY_SIZES[food.category];
  if (sizes) return { sizes, loose: false };
  return { sizes: [], loose: true, step: looseStep(need, unit) };
}
