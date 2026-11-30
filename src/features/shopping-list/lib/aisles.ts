import { AISLES } from '@/lib/food/types';
import type { FoodCategory, FoodItem } from '@/lib/food/types';

/** Store-walk order = the food library's AISLES order (Produce first ... Frozen, Other). */
export const AISLE_ORDER: readonly string[] = AISLES;

const CATEGORY_AISLE: Record<FoodCategory, string> = {
  vegetable: 'Produce',
  fruit: 'Produce',
  dairy: 'Dairy & Eggs',
  egg: 'Dairy & Eggs',
  meat: 'Meat & Seafood',
  poultry: 'Meat & Seafood',
  seafood: 'Meat & Seafood',
  bakery: 'Bakery',
  grain: 'Grains & Pulses',
  legume: 'Grains & Pulses',
  nut_seed: 'Grains & Pulses',
  spice_herb: 'Spices & Masalas',
  oil_fat: 'Oils & Condiments',
  condiment: 'Oils & Condiments',
  sweetener: 'Grains & Pulses',
  beverage: 'Snacks & Beverages',
  other: 'Other',
};

const ALIASES: [RegExp, string][] = [
  [/produce|vegetable|fruit|greens/i, 'Produce'],
  [/dairy|egg|milk/i, 'Dairy & Eggs'],
  [/meat|seafood|fish|poultry|chicken/i, 'Meat & Seafood'],
  [/bakery|bread/i, 'Bakery'],
  [/grain|pulse|rice|flour|dal|lentil|staple/i, 'Grains & Pulses'],
  [/spice|masala|herb/i, 'Spices & Masalas'],
  [/oil|condiment|sauce/i, 'Oils & Condiments'],
  [/snack|beverage|drink/i, 'Snacks & Beverages'],
  [/frozen/i, 'Frozen'],
];

/** Always returns one of AISLES. Unknown spellings are matched loosely, then by category, then "Other". */
export function normalizeAisle(food: FoodItem | null | undefined, raw?: string): string {
  const candidates = [food?.aisle, raw].filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  for (const c of candidates) {
    const exact = AISLE_ORDER.find((a) => a.toLowerCase() === c.trim().toLowerCase());
    if (exact) return exact;
    const alias = ALIASES.find(([re]) => re.test(c));
    if (alias) return alias[1];
  }
  if (food) return CATEGORY_AISLE[food.category] ?? 'Other';
  return 'Other';
}

/** Rank in the store walk; unknown labels sort last. */
export function aisleRank(aisle: string): number {
  const i = AISLE_ORDER.indexOf(aisle);
  return i === -1 ? AISLE_ORDER.length : i;
}

export interface GroupableItem {
  aisle: string;
  name: string;
  checked: boolean;
  inPantry: boolean;
  unquantified: boolean;
}

export type ItemGroupKind = 'aisle' | 'staples' | 'pantry';
export interface ItemGroup<T> {
  kind: ItemGroupKind;
  label: string;
  items: T[];
}

/**
 * Store-walk grouping: one group per aisle (in AISLES order), then "Check your staples" ("to taste" items) and
 * "Already in your pantry". Inside a group unchecked items come first, then A-Z. Stable sort, O(n log n).
 */
export function groupByAisle<T extends GroupableItem>(items: T[]): ItemGroup<T>[] {
  const cmp = (a: T, b: T) => Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name);
  const buy = items.filter((i) => !i.inPantry && !i.unquantified);
  const staples = items.filter((i) => !i.inPantry && i.unquantified).sort(cmp);
  const inPantry = items.filter((i) => i.inPantry).sort(cmp);
  const byAisle = new Map<string, T[]>();
  for (const it of buy) byAisle.set(it.aisle, [...(byAisle.get(it.aisle) ?? []), it]);
  const groups: ItemGroup<T>[] = [...byAisle.entries()]
    .sort((a, b) => aisleRank(a[0]) - aisleRank(b[0]) || a[0].localeCompare(b[0]))
    .map(([label, list]) => ({ kind: 'aisle' as const, label, items: list.sort(cmp) }));
  if (staples.length) groups.push({ kind: 'staples', label: 'Check your staples', items: staples });
  if (inPantry.length) groups.push({ kind: 'pantry', label: 'Already in your pantry', items: inPantry });
  return groups;
}
