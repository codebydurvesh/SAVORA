import type { Nutrients } from '@/lib/food';

/**
 * FDA Daily Values (21 CFR 101.9(c)(9), adults and children >= 4 years) used for the Nutrition Facts label.
 * Kept here (not taken from `@/lib/food` DAILY_VALUES) so the label never silently changes if the shared
 * constant is tuned. Total sugars and protein have no %DV on a label (FDA gives none without a claim).
 */
export const FDA_DV: Partial<Record<keyof Nutrients, number>> = {
  fat: 78,
  saturatedFat: 20,
  cholesterol: 300, // mg
  sodium: 2300, // mg
  carbs: 275,
  fiber: 28,
};

/** WHO guidance used by the calculator / coach. */
export const WHO_SODIUM_LIMIT_MG = 2000;
export const FIBRE_G_PER_1000_KCAL = 14;
export const FREE_SUGAR_MAX_SHARE = 0.1;

/** Fallback targets when a user never saved any (2,000 kcal at 20 / 50 / 30 %). */
export const DEFAULT_TARGETS = { calories: 2000, proteinG: 100, carbsG: 250, fatG: 67 } as const;
