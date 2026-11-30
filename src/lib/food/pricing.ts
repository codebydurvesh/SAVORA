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
import type { ParsedIngredient } from './types';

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
