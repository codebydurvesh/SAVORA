/**
 * Quantity scaling for substitutions.
 *
 * Ratio semantics:
 *  - `ratio` multiplies the amount in the SAME unit ("1 cup butter" -> 0.8 cup ghee).
 *  - `per` is an explicit replacement for ONE unit of a counted original (egg, clove, onion):
 *    "2 large" eggs + per "1 tbsp ground flaxseed + 3 tbsp water" -> "2 tbsp ground flaxseed + 6 tbsp water".
 *  - If the original is count-like (no unit, or piece / clove / slice / can ...) and the edge has `per`, `per` wins.
 *  - If the original is a weight/volume and the edge only has `per`, the count is estimated from the food's piece weight.
 *  - Quantities with no amount ("to taste", "for topping") pass through unchanged.
 */
import { formatAmount, parseQuantityDetail, scaleQuantity as scaleQty, unitKind, toGrams, type FoodItem } from '@/lib/food';

const NUM_TOKEN = /(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)/g;

function toNumber(tok: string): number {
  const t = tok.trim();
  const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = t.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return Number(t);
}

/** Multiply every number in a text ("1 tbsp flax + 3 tbsp water" x 2 -> "2 tbsp flax + 6 tbsp water"). */
export function scaleText(text: string, factor: number): string {
  if (!Number.isFinite(factor) || factor <= 0) return text;
  return text.replace(NUM_TOKEN, (m) => formatAmount(toNumber(m) * factor));
}

/** "1 : 3/4" - amount of substitute per 1 of the original. */
export function ratioLabel(c: { ratio: number; per?: string }): string {
  if (c.per) return `per 1: ${c.per}`;
  return c.ratio === 1 ? '1 : 1' : `1 : ${formatAmount(c.ratio)}`;
}

/** "3/4 as much", "the same amount", "2x as much". */
export function asMuch(ratio: number): string {
  if (Math.abs(ratio - 1) < 0.01) return 'the same amount';
  if (ratio > 1) return `${formatAmount(ratio)}x as much`;
  return `${formatAmount(ratio)} as much`;
}

/** "1 cups" -> "1 cup", "3/4 cups" -> "3/4 cup", "1 1/2 cup" -> "1 1/2 cups" (the food lib keeps the original unit spelling). */
function fixCupPlural(qty: string): string {
  return qty.replace(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)\s*cups?\b/i, (_m, num: string) => `${num} ${toNumber(num) <= 1 ? 'cup' : 'cups'}`);
}

const isCountLike = (unit: string | null): boolean => unit === null || unitKind(unit) === 'count';

export interface ScaledQuantity {
  qty: string;
  /** count factor used for `per` swaps (null when ratio scaling was used) */
  count: number | null;
  usedPer: boolean;
}

/** Quantity of the substitute for an original quantity string. Never throws. */
export function scaleSubstituteQuantity(
  origQty: string,
  c: { ratio: number; per?: string },
  srcFood?: FoodItem | null
): ScaledQuantity {
  const text = typeof origQty === 'string' ? origQty : '';
  let d;
  try {
    d = parseQuantityDetail(text);
  } catch {
    return { qty: c.per ?? text, count: null, usedPer: false };
  }
  if (d.amount === null) return { qty: c.per ?? text, count: null, usedPer: Boolean(c.per) };

  if (c.per) {
    if (isCountLike(d.unit)) return { qty: scaleText(c.per, d.amount), count: d.amount, usedPer: true };
    // weight / volume original with a per-unit edge: estimate how many units that weight represents
    const grams = toGrams(d.amount, d.unit, srcFood ?? undefined);
    const piece = srcFood?.gramsPerUnit?.piece ?? srcFood?.gramsPerUnit?.clove;
    const n = grams && piece ? Math.max(0.5, Math.round((grams / piece) * 2) / 2) : 1;
    return { qty: scaleText(c.per, n), count: n, usedPer: true };
  }
  return { qty: fixCupPlural(scaleQty(text, c.ratio)), count: d.amount, usedPer: false };
}

/**
 * How a substitute is written into an ingredient list: `{ name, quantity }`. For `per` swaps the first component
 * of the scaled text becomes the quantity and the rest is appended, e.g. "2 tbsp ground flaxseed + 6 tbsp water" ->
 * name "ground flaxseed", quantity "2 tbsp (+ 6 tbsp water)".
 */
export function ingredientLine(
  node: { name: string; listName?: string },
  scaled: ScaledQuantity,
  c: { per?: string }
): { name: string; quantity: string } {
  const listName = node.listName ?? node.name;
  if (!scaled.usedPer || !c.per) return { name: listName, quantity: scaled.qty };
  const [first, ...rest] = scaled.qty.split(/\s*\+\s*/);
  let d;
  try {
    d = parseQuantityDetail(first);
  } catch {
    return { name: listName, quantity: scaled.qty };
  }
  if (d.amount === null) return { name: listName, quantity: scaled.qty };
  const head = `${formatAmount(d.amount)}${d.unit ? ' ' + d.unit : ''}`;
  const name = d.rest.trim() || listName;
  const quantity = rest.length ? `${head} (+ ${rest.join(' + ')})` : head;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), quantity };
}
