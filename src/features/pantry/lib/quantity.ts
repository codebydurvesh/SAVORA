/**
 * Quantity canonicalisation (the unit contract in `types.ts`), formatting, and the impact snapshot (Rs / grams / kg CO2e).
 * PURE.
 */
import { normalizeUnit, toGrams, toMl, type FoodItem } from '@/lib/food';
import { CATEGORY_CO2, RESCUE_WINDOW_DAYS, type CategoryKey, type PantryUnit } from '../data/constants';
import type { ImpactSnapshot, Outcome } from '../types';

export interface CanonicalQty {
  quantity: number;
  unit: PantryUnit;
  /** grams in ONE unit (undefined = unknown, e.g. a pack of unknown weight) */
  unitGrams?: number;
}

const round = (n: number, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;

function isLiquid(food: FoodItem | null): boolean {
  return !!food && (food.densityGPerMl != null || food.category === 'beverage' || food.category === 'oil_fat');
}

/** Grams in one `unit` of `food` (g=1, ml=density, piece/bunch from the catalogue, pack unknown). */
export function unitGramsFor(unit: PantryUnit, food: FoodItem | null): number | undefined {
  switch (unit) {
    case 'g':
      return 1;
    case 'ml':
      return food?.densityGPerMl ?? 1;
    case 'piece':
      return food?.gramsPerUnit?.piece ?? undefined;
    case 'bunch':
      return toGrams(1, 'bunch', food) ?? undefined;
    default:
      return undefined;
  }
}

/**
 * Map any parsed amount + unit (kg, cups, dozen, cloves, packet ...) onto the five storable units.
 *   weight -> g | l, ml -> ml | cup/tbsp/tsp -> g (ml for liquids) | dozen -> piece x12 | packet/jar/can/loaf -> pack
 *   clove/slice/head/... -> g when the weight is known, else piece | no amount -> 1 piece (or 1 pack when pieces are unknown)
 */
export function canonicalise(amount: number | null, unit: string | null, food: FoodItem | null): CanonicalQty & { defaulted: boolean } {
  const u = unit ? normalizeUnit(unit) : null;
  const done = (quantity: number, unitOut: PantryUnit, defaulted = false) => ({
    quantity: round(quantity, 3),
    unit: unitOut,
    unitGrams: unitGramsFor(unitOut, food),
    defaulted,
  });

  if (amount == null || !(amount > 0)) {
    const pieceKnown = food?.gramsPerUnit?.piece != null;
    return done(1, pieceKnown ? 'piece' : 'pack', true);
  }
  if (u == null || u === 'piece') return done(amount, 'piece');
  if (u === 'dozen') return done(amount * 12, 'piece');
  if (u === 'bunch') return done(amount, 'bunch');
  if (u === 'pack' || u === 'can' || u === 'loaf') return done(amount, 'pack');

  const grams = toGrams(amount, u, food);
  const ml = toMl(amount, u);
  if (u === 'g' || u === 'kg' || u === 'mg' || u === 'oz' || u === 'lb') return done(grams ?? amount, 'g');
  if (ml != null) {
    // litres / millilitres are always liquid; spoon & cup measures are liquid only for liquid foods
    if (u === 'ml' || u === 'l' || isLiquid(food) || !food) return done(ml, 'ml');
    if (grams != null) return done(grams, 'g');
    return done(ml, 'ml');
  }
  if (grams != null) return done(grams, 'g');
  return done(amount, 'piece');
}

/** Total grams of `quantity` units, or null when unknown. */
export function gramsOf(item: { quantity: number; unit: string; unitGrams?: number | null }, quantity = item.quantity): number | null {
  if (item.unitGrams != null && item.unitGrams > 0) return quantity * item.unitGrams;
  if (item.unit === 'g') return quantity;
  if (item.unit === 'ml') return quantity;
  return null;
}

/** "1.5 kg", "500 ml", "6 pcs", "1 bunch", "2 packs". */
export function formatQty(quantity: number, unit: string): string {
  if (unit === 'g') return quantity >= 1000 ? `${round(quantity / 1000, 2)} kg` : `${round(quantity, 1)} g`;
  if (unit === 'ml') return quantity >= 1000 ? `${round(quantity / 1000, 2)} l` : `${round(quantity, 1)} ml`;
  const n = round(quantity, 2);
  if (unit === 'piece') return `${n} ${n === 1 ? 'pc' : 'pcs'}`;
  if (unit === 'bunch') return `${n} ${n === 1 ? 'bunch' : 'bunches'}`;
  return `${n} ${n === 1 ? 'pack' : 'packs'}`;
}

interface ValueInput {
  quantity: number;
  originalQuantity?: number;
  price?: number | null;
  unit: string;
  unitGrams?: number | null;
}

/** Rupee value of `q` units: the price paid pro-rata, else the catalogue price per 100 g. `estimated` when not from a price. */
export function valueOf(item: ValueInput, food: FoodItem | null, q = item.quantity): { valueInr: number; estimated: boolean } {
  const orig = item.originalQuantity && item.originalQuantity > 0 ? item.originalQuantity : item.quantity;
  if (item.price != null && item.price > 0 && orig > 0) return { valueInr: round((item.price * q) / orig), estimated: false };
  const g = gramsOf(item, q);
  if (g != null && food) return { valueInr: round((food.pricePer100g * g) / 100), estimated: true };
  return { valueInr: 0, estimated: true };
}

export function co2Of(grams: number, food: FoodItem | null, category: string): number {
  const perKg = food?.co2KgPerKg ?? CATEGORY_CO2[(category in CATEGORY_CO2 ? category : 'other') as CategoryKey];
  return round((perKg * grams) / 1000, 3);
}

/** The snapshot written once when an item (or part of it) is consumed / wasted / donated, so history never drifts. */
export function computeImpact(
  item: ValueInput & { category: string },
  food: FoodItem | null,
  q: number,
  outcome: Outcome,
  daysLeft: number
): ImpactSnapshot {
  const g = gramsOf(item, q);
  const val = valueOf(item, food, q);
  return {
    grams: round(g ?? 0, 1),
    valueInr: val.valueInr,
    co2Kg: co2Of(g ?? 0, food, item.category),
    daysLeftAtResolve: daysLeft,
    rescued: outcome === 'consumed' && daysLeft >= 0 && daysLeft <= RESCUE_WINDOW_DAYS,
    estimated: val.estimated || g == null,
  };
}
