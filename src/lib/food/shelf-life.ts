/**
 * Shelf life + storage helpers (used by the pantry / food-waste feature).
 *
 * `getShelfLifeDays` returns the catalogue figure for the storage location, or `null` when the food is unknown
 * OR the catalogue does not recommend that location (e.g. milk in the pantry, fresh spinach in the pantry).
 * Callers should then pick `bestStorageLocation(food)` or apply their own default.
 *
 * Figures are conservative food-safety numbers for UNOPENED / whole food; `adjustForOpened` shortens them for
 * opened packs.
 */
import type { FoodItem } from './types';

export type StorageLocation = 'pantry' | 'fridge' | 'freezer';

export function getShelfLifeDays(food: FoodItem | null, location: StorageLocation): number | null {
  if (!food) return null;
  const d = food.shelfLifeDays?.[location];
  return typeof d === 'number' && d > 0 ? d : null;
}

/** Where this food is normally kept: freezer for frozen aisle items, pantry for long-life staples, else fridge. */
export function bestStorageLocation(food: FoodItem | null): StorageLocation {
  if (!food) return 'pantry';
  const { pantry, fridge, freezer } = food.shelfLifeDays;
  if (food.aisle === 'Frozen') return 'freezer';
  if (food.category === 'bakery') return 'pantry';
  if (pantry && (pantry >= 14 || !fridge)) return 'pantry';
  if (fridge) return 'fridge';
  if (freezer) return 'freezer';
  return 'pantry';
}

/** Opened packs last less: dairy/condiments/cooked foods get hard caps, everything else loses 40 %. */
export function adjustForOpened(days: number, food: FoodItem | null, location: StorageLocation): number {
  if (!Number.isFinite(days) || days <= 0) return days;
  if (!food) return Math.max(1, Math.floor(days * 0.6));
  if (location === 'freezer') return days;
  if (food.category === 'dairy' || food.category === 'egg') return Math.max(1, Math.min(days, 5));
  if (food.category === 'condiment' || food.category === 'beverage') return Math.max(1, Math.min(days, location === 'fridge' ? 30 : 60));
  if (food.id.endsWith('_cooked')) return Math.max(1, Math.min(days, 3));
  if (food.category === 'grain' || food.category === 'legume' || food.category === 'spice_herb' || food.category === 'sweetener' || food.category === 'oil_fat') {
    return Math.max(1, Math.floor(days * 0.8));
  }
  return Math.max(1, Math.floor(days * 0.6));
}

/** Suggested expiry date for a purchase: purchasedAt + shelf life (shortened if already opened). Null if unknown. */
export function suggestExpiry(
  food: FoodItem | null,
  location: StorageLocation,
  purchasedAt: Date = new Date(),
  opened = false
): Date | null {
  let days = getShelfLifeDays(food, location);
  if (days === null) return null;
  if (opened) days = adjustForOpened(days, food, location);
  const d = new Date(purchasedAt.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}
