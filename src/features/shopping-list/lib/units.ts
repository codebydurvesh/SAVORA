import type { FoodItem, ParsedIngredient } from '@/lib/food/types';
import type { BaseUnit } from './types';

/**
 * Unit-dimension graph. Everything is normalised to ONE base unit per food:
 *   liquids -> ml (milk, oil, stock ...) · eggs -> piece · every other known food -> g · unknown foods keep the
 *   dimension of the unit they were written in (g / ml / piece).
 * Cross-dimension bridges (ml <-> g, piece <-> g) go through the food's density and gramsPerUnit.
 */

export const round2 = (x: number): number => Math.round(x * 100) / 100;

const WEIGHT_UNITS = new Set(['g', 'kg', 'mg', 'oz', 'lb']);
const VOLUME_UNITS = new Set(['ml', 'l', 'tsp', 'tbsp', 'cup', 'fl_oz', 'pint', 'quart', 'gallon']);

const LIQUID_NAME = /\b(milk|cream|oil|juice|broth|stock|vinegar|sauce|wine|syrup|water|ghee|buttermilk)\b/i;
const NOT_LIQUID_NAME = /\b(powder|cheese|sour cream|paste|cooked|noodles?|rice|flour)\b/i;

/** Liquids are bought and measured in ml. */
export function isLiquid(food: FoodItem | null | undefined): boolean {
  if (!food) return false;
  const text = `${food.id} ${food.name}`.replace(/_/g, ' ');
  if (NOT_LIQUID_NAME.test(text)) return false;
  if (food.category === 'oil_fat' || food.category === 'beverage') return food.densityGPerMl != null || LIQUID_NAME.test(text);
  return food.densityGPerMl != null && LIQUID_NAME.test(text);
}

/** The base unit all quantities of this food are kept in. */
export function preferredUnit(food: FoodItem | null | undefined): BaseUnit {
  if (!food) return 'piece';
  if (isLiquid(food)) return 'ml';
  if (food.category === 'egg') return 'piece';
  return 'g';
}

/** Grams in one base unit of this food, or null when unknown (a piece of something with no piece weight). */
export function gramsPer(food: FoodItem | null | undefined, unit: BaseUnit): number | null {
  if (unit === 'g') return 1;
  if (unit === 'ml') return food?.densityGPerMl && food.densityGPerMl > 0 ? food.densityGPerMl : 1;
  const p = food?.gramsPerUnit?.piece;
  return p && p > 0 ? p : null;
}

/** Convert between base units through grams. Returns null when the bridge is impossible. */
export function convertBase(qty: number, from: BaseUnit, to: BaseUnit, food: FoodItem | null | undefined): number | null {
  if (from === to) return qty;
  const fromG = gramsPer(food, from);
  const toG = gramsPer(food, to);
  if (fromG == null || toG == null) return null;
  // ml <-> g of an unknown food is only meaningful as water; piece needs the food's piece weight
  if (!food && (from === 'piece' || to === 'piece')) return null;
  return (qty * fromG) / toG;
}

/**
 * Quantity of a parsed ingredient in its base unit, or null when it carries no amount ("to taste").
 * `factor` scales it (servings / range upper bound).
 */
export function toBase(p: ParsedIngredient, factor = 1): { qty: number; unit: BaseUnit } | null {
  if (p.amount == null || !(p.amount > 0) || !Number.isFinite(factor) || factor <= 0) return null;
  const food = p.food;
  const unitName = p.unit ?? 'piece';
  if (food) {
    const unit = preferredUnit(food);
    const per = gramsPer(food, unit);
    if (p.grams != null && per) return { qty: round2((p.grams * factor) / per), unit };
    // weight unknown (e.g. "2 large" of something with no piece weight): count it in pieces
    return { qty: round2(p.amount * factor), unit: 'piece' };
  }
  if (WEIGHT_UNITS.has(unitName) && p.grams != null) return { qty: round2(p.grams * factor), unit: 'g' };
  if (VOLUME_UNITS.has(unitName) && p.grams != null) return { qty: round2(p.grams * factor), unit: 'ml' }; // 1 g/ml (water)
  return { qty: round2(p.amount * factor), unit: 'piece' };
}

/** Nice human number: 1.5 -> "1.5", 120 -> "120", 997 -> "995". */
export function niceNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  let v: number;
  if (n < 10) v = Math.round(n * 10) / 10;
  else if (n < 100) v = Math.round(n);
  else if (n < 1000) v = Math.round(n / 5) * 5;
  else v = Math.round(n);
  return String(v);
}

function trim2(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 1500 g -> "1.5 kg", 1000 ml -> "1 L", 3 piece -> "3 pcs". */
export function formatQuantity(qty: number, unit: BaseUnit): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (unit === 'g') return qty >= 1000 ? `${trim2(qty / 1000)} kg` : `${niceNumber(qty)} g`;
  if (unit === 'ml') return qty >= 1000 ? `${trim2(qty / 1000)} L` : `${niceNumber(qty)} ml`;
  const n = Math.round(qty * 10) / 10;
  return `${trim2(n)} ${n === 1 ? 'pc' : 'pcs'}`;
}

/** "~3 pcs" for count-like produce whose quantity is kept in grams (null when not applicable). */
export function approxPieces(qty: number, unit: BaseUnit, food: FoodItem | null | undefined): string | null {
  if (unit !== 'g' || !food) return null;
  if (food.category !== 'vegetable' && food.category !== 'fruit') return null;
  const piece = food.gramsPerUnit?.piece;
  if (!piece || piece < 20) return null;
  const n = qty / piece;
  if (n < 1) return null;
  const rounded = Math.round(n);
  return `~${rounded} ${rounded === 1 ? 'pc' : 'pcs'}`;
}

/** Friendly quantity incl. the piece hint: "480 g (~4 pcs)". */
export function formatWithPieces(qty: number, unit: BaseUnit, food?: FoodItem | null): string {
  const main = formatQuantity(qty, unit);
  const approx = approxPieces(qty, unit, food);
  return approx ? `${main} (${approx})` : main;
}
