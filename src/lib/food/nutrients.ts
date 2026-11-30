/**
 * Nutrient arithmetic.
 *
 * Small, pure helpers shared by nutrition, diets and the enrich pipeline. `DAILY_VALUES` are the FDA
 * "Daily Value" reference amounts for a 2,000 kcal diet (used for % DV bars in the UI).
 */
import type { Nutrients } from './types';

export const NUTRIENT_KEYS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'sodium',
  'saturatedFat',
  'cholesterol',
] as const satisfies readonly (keyof Nutrients)[];

export const ZERO_NUTRIENTS: Nutrients = Object.freeze({
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  fiber: 0,
  sugar: 0,
  sodium: 0,
  saturatedFat: 0,
  cholesterol: 0,
});

/** Reference daily intake (2,000 kcal diet). sodium/cholesterol in mg, others in g (calories in kcal). */
export const DAILY_VALUES: Nutrients = Object.freeze({
  calories: 2000,
  protein: 50,
  carbs: 275,
  fat: 78,
  fiber: 28,
  sugar: 50,
  sodium: 2300,
  saturatedFat: 20,
  cholesterol: 300,
});

/** Returns a NEW object; never mutates the inputs (so frozen constants are safe to pass in). */
export function addNutrients(a: Nutrients, b: Nutrients): Nutrients {
  return {
    calories: a.calories + b.calories,
    protein: a.protein + b.protein,
    carbs: a.carbs + b.carbs,
    fat: a.fat + b.fat,
    fiber: a.fiber + b.fiber,
    sugar: a.sugar + b.sugar,
    sodium: a.sodium + b.sodium,
    saturatedFat: a.saturatedFat + b.saturatedFat,
    cholesterol: a.cholesterol + b.cholesterol,
  };
}

/** Multiply every nutrient by `f` (non-finite factors are treated as 0). Returns a NEW object. */
export function scaleNutrients(n: Nutrients, f: number): Nutrients {
  const k = Number.isFinite(f) ? f : 0;
  return {
    calories: n.calories * k,
    protein: n.protein * k,
    carbs: n.carbs * k,
    fat: n.fat * k,
    fiber: n.fiber * k,
    sugar: n.sugar * k,
    sodium: n.sodium * k,
    saturatedFat: n.saturatedFat * k,
    cholesterol: n.cholesterol * k,
  };
}

/** Sum a list of nutrient objects. */
export function sumNutrients(list: Nutrients[]): Nutrients {
  return list.reduce((acc, n) => addNutrients(acc, n), { ...ZERO_NUTRIENTS });
}

/** Round every nutrient to `digits` decimals (default 1). */
export function roundNutrients(n: Nutrients, digits = 1): Nutrients {
  const m = 10 ** digits;
  const r = (x: number) => Math.round(x * m) / m;
  return {
    calories: r(n.calories),
    protein: r(n.protein),
    carbs: r(n.carbs),
    fat: r(n.fat),
    fiber: r(n.fiber),
    sugar: r(n.sugar),
    sodium: r(n.sodium),
    saturatedFat: r(n.saturatedFat),
    cholesterol: r(n.cholesterol),
  };
}

/** Each nutrient as a percentage of its daily value (e.g. 12.5 means 12.5 % DV). */
export function percentDailyValue(n: Nutrients): Nutrients {
  return {
    calories: (n.calories / DAILY_VALUES.calories) * 100,
    protein: (n.protein / DAILY_VALUES.protein) * 100,
    carbs: (n.carbs / DAILY_VALUES.carbs) * 100,
    fat: (n.fat / DAILY_VALUES.fat) * 100,
    fiber: (n.fiber / DAILY_VALUES.fiber) * 100,
    sugar: (n.sugar / DAILY_VALUES.sugar) * 100,
    sodium: (n.sodium / DAILY_VALUES.sodium) * 100,
    saturatedFat: (n.saturatedFat / DAILY_VALUES.saturatedFat) * 100,
    cholesterol: (n.cholesterol / DAILY_VALUES.cholesterol) * 100,
  };
}

/** Share of calories coming from protein / carbs / fat (Atwater 4-4-9). Sums to ~1 when calories > 0. */
export function macroCalorieShare(n: Nutrients): { protein: number; carbs: number; fat: number } {
  const p = n.protein * 4;
  const c = Math.max(0, n.carbs - n.fiber) * 4 + n.fiber * 2;
  const f = n.fat * 9;
  const total = p + c + f;
  if (total <= 0) return { protein: 0, carbs: 0, fat: 0 };
  return { protein: p / total, carbs: c / total, fat: f / total };
}
