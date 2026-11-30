/**
 * Expiry prediction (location-aware, opened-aware) and relocation. PURE (reads only the food catalogue).
 *
 *   baseDays(food, category, location)   catalogue figure -> category fallback -> generic, with a confidence level
 *   predictExpiry(...)                   purchasedAt + base life; opening can only SHORTEN it. O(1)
 *   relocate(...)                        life-fraction conservation when an item moves fridge <-> freezer <-> pantry. O(1)
 *
 * Predictions are estimates: callers label them "predicted" in the UI.
 */
import { adjustForOpened, bestStorageLocation, getShelfLifeDays, type FoodItem } from '@/lib/food';
import {
  CATEGORY_SHELF_LIFE,
  COOKED_SHELF_LIFE,
  DAY_MS,
  GENERIC_SHELF_LIFE,
  OPEN_FACTOR_DEFAULT,
  type CategoryKey,
  type Loc,
} from '../data/constants';
import { addDays, endOfDayIST } from './freshness';
import type { Basis, Confidence, PredictionInfo } from '../types';

export interface BaseLife extends PredictionInfo {
  days: number;
}

export interface ExpiryInput {
  food: FoodItem | null;
  category?: string;
  location: Loc;
  purchasedAt: Date;
  opened?: boolean;
  openedAt?: Date;
  cooked?: boolean;
}

export interface ExpiryPrediction extends PredictionInfo {
  expiresAt: Date;
  /** whole days from purchase to expiry (freshness denominator) */
  totalDays: number;
  openedApplied: boolean;
}

export function categoryOf(food: FoodItem | null, fallback?: string): CategoryKey {
  if (food) return food.category;
  return (fallback && fallback in CATEGORY_SHELF_LIFE ? fallback : 'other') as CategoryKey;
}

/** Where to keep a food by default (catalogue helper; unknown foods go to the fridge-safe 'pantry' default). */
export function defaultLocation(food: FoodItem | null): Loc {
  return bestStorageLocation(food);
}

/** Unopened shelf life for a location with the basis/confidence of the figure. */
export function baseDays(food: FoodItem | null, category: CategoryKey, location: Loc, cooked = false): BaseLife {
  if (cooked) {
    const fromFood = food?.id.endsWith('_cooked') ? getShelfLifeDays(food, location) : null;
    const days = fromFood ?? COOKED_SHELF_LIFE[location];
    return { days, baseDays: days, basis: 'cooked', confidence: fromFood ? 'high' : 'medium' };
  }
  const fromFood = getShelfLifeDays(food, location);
  if (fromFood != null) return { days: fromFood, baseDays: fromFood, basis: 'food', confidence: 'high' };
  const fromCat = CATEGORY_SHELF_LIFE[category]?.[location];
  if (fromCat != null) return { days: fromCat, baseDays: fromCat, basis: 'category', confidence: 'medium' };
  const generic = GENERIC_SHELF_LIFE[location];
  return { days: generic, baseDays: generic, basis: 'default', confidence: 'low' };
}

function openedLife(days: number, food: FoodItem | null, category: CategoryKey, location: Loc, cooked: boolean): number {
  if (cooked) return Math.max(1, Math.min(days, 3));
  if (food) return adjustForOpened(days, food, location);
  if (location === 'freezer') return days;
  const f = OPEN_FACTOR_DEFAULT[category] ?? 0.6;
  return Math.max(1, Math.round(days * f));
}

export function predictExpiry(input: ExpiryInput, now: Date = new Date()): ExpiryPrediction {
  const category = categoryOf(input.food, input.category);
  const b = baseDays(input.food, category, input.location, !!input.cooked);
  let expires = addDays(input.purchasedAt, b.days);
  let openedApplied = false;
  if (input.opened) {
    const life = openedLife(b.days, input.food, category, input.location, !!input.cooked);
    const byOpening = addDays(input.openedAt ?? now, life);
    if (byOpening.getTime() < expires.getTime()) {
      expires = byOpening;
      openedApplied = true;
    }
  }
  const expiresAt = endOfDayIST(expires);
  const totalDays = Math.max(1, Math.ceil((expiresAt.getTime() - input.purchasedAt.getTime()) / DAY_MS));
  return { expiresAt, totalDays, openedApplied, baseDays: b.baseDays, basis: b.basis, confidence: b.confidence };
}

/**
 * Moving an item to another storage location (life-fraction conservation):
 *   age     = share of the current life already used (0..1)
 *   remDays = (1 - age) * baseLife(newLocation)        // x0.5 thaw penalty when leaving the freezer
 * Freezing therefore preserves the remaining fraction against the freezer's much longer base life.
 */
export function relocate(
  item: {
    food: FoodItem | null;
    category?: string;
    from: Loc;
    to: Loc;
    purchasedAt: Date;
    expiresAt: Date;
    shelfLifeDays?: number;
    cooked?: boolean;
  },
  now: Date = new Date()
): { expiresAt: Date; totalDays: number } & PredictionInfo {
  const category = categoryOf(item.food, item.category);
  const total = Math.max(1, item.shelfLifeDays ?? (item.expiresAt.getTime() - item.purchasedAt.getTime()) / DAY_MS);
  const elapsed = Math.max(0, (now.getTime() - item.purchasedAt.getTime()) / DAY_MS);
  const age = Math.min(1, Math.max(0, elapsed / total));
  const b = baseDays(item.food, category, item.to, !!item.cooked);
  const thaw = item.from === 'freezer' && item.to !== 'freezer' ? 0.5 : 1;
  const remaining = Math.max(0, (1 - age) * b.days * thaw);
  const expiresAt = endOfDayIST(addDays(now, remaining));
  return {
    expiresAt,
    totalDays: Math.max(1, Math.ceil(elapsed + remaining)),
    baseDays: b.baseDays,
    basis: b.basis as Basis,
    confidence: b.confidence as Confidence,
  };
}
