import type { FoodItem } from '@/lib/food/types';
import type { BaseUnit, EngineEnv, ListTotals, StoredItem } from './types';
import { gramsPer, round2 } from './units';

export interface PriceResult {
  cost: number;
  /** a price could be determined at all (unknown foods / piece-only foods are "price unknown") */
  priced: boolean;
  estimated: boolean;
}

/** INR for `qty` base units of `food` (via the food library's price table). */
export function priceQty(food: FoodItem | null, qty: number, unit: BaseUnit, env: EngineEnv): PriceResult {
  if (!food || !(qty > 0)) return { cost: 0, priced: false, estimated: true };
  const per = gramsPer(food, unit);
  if (per == null) return { cost: 0, priced: false, estimated: true };
  const r = env.unitPrice(food, qty * per);
  return { cost: round2(r.cost), priced: true, estimated: r.estimated };
}

/** Small packs cost more per unit than big ones (the DP uses this to prefer sensible pack mixes). */
export function packPremium(grams: number): number {
  if (grams < 150) return 0.15;
  if (grams < 300) return 0.08;
  return 0;
}

export function packPrice(food: FoodItem | null, size: number, unit: BaseUnit, env: EngineEnv): number {
  const base = priceQty(food, size, unit, env);
  const per = gramsPer(food, unit) ?? 1;
  return round2(base.cost * (1 + packPremium(size * per)));
}

/** Totals of a list. `checked` does not affect cost; `checkedCount` is derived on read elsewhere. */
export function computeTotals(items: Pick<StoredItem, 'inPantry' | 'estimatedCost' | 'quantity' | 'pack' | 'pantryValue' | 'priceSource' | 'unquantified'>[]): ListTotals {
  let estimatedCost = 0;
  let neededCost = 0;
  let wasteCost = 0;
  let pantrySavings = 0;
  let itemCount = 0;
  let unpricedCount = 0;
  for (const it of items) {
    pantrySavings += it.pantryValue || 0;
    if (it.inPantry) continue;
    itemCount += 1;
    estimatedCost += it.estimatedCost || 0;
    const bought = it.pack?.bought ?? 0;
    if (bought > 0 && it.estimatedCost > 0) {
      const share = Math.min(1, it.quantity / bought);
      neededCost += it.estimatedCost * share;
      wasteCost += it.estimatedCost * (1 - share);
    } else {
      neededCost += it.estimatedCost || 0;
    }
    if (it.priceSource === 'none' && !it.unquantified) unpricedCount += 1;
  }
  return {
    estimatedCost: round2(estimatedCost),
    itemCount,
    neededCost: round2(neededCost),
    pantrySavings: round2(pantrySavings),
    wasteCost: round2(wasteCost),
    unpricedCount,
  };
}
