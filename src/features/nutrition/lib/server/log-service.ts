/**
 * Food-log persistence helpers (SERVER-ONLY). All dates are client-local 'YYYY-MM-DD' strings.
 */
import { Types } from 'mongoose';
import { ApiError } from '@/lib/api';
import { getFoodById } from '@/lib/food/catalog';
import { addNutrients, scaleNutrients, ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import type { Nutrients } from '@/lib/food/types';
import { NutritionLog, type INutritionLog } from '@/models/NutritionLog';
import { User } from '@/models/User';
import { MEALS, type DayView, type LogEntry, type Meal, type RangeView, type Targets } from '../../types';
import { buildAnalysis } from '../analyzer';
import { coverageFraction } from '../coverage';
import { addDays } from '../dates';
import { toTargets } from '../targets';
import { buildSeries, computeStats, fillDays, type RawDayRow } from '../log-stats';
import { loadRecipeEntries } from './analysis-service';
import type { z } from 'zod';
import type { logCreate } from '../schemas';

export const MAX_ENTRIES_PER_DAY = 60;

export async function getUserTargets(userId: string): Promise<{ targets: Targets; weightKg?: number; goal?: 'lose' | 'maintain' | 'gain' | 'muscle' }> {
  const u = await User.findById(userId).select('profile').lean();
  return { targets: toTargets(u?.profile), weightKg: u?.profile?.weightKg, goal: u?.profile?.healthGoal };
}

type LogInput = z.infer<typeof logCreate>;

export interface EntryFields {
  name: string;
  source: INutritionLog['source'];
  recipe?: Types.ObjectId;
  foodId?: string;
  portion: INutritionLog['portion'];
  basis: Nutrients;
  nutrients: Nutrients;
  coverage?: number;
}

/** Resolve a create-request into the snapshot fields (recipe/food lookups happen here). */
export async function buildEntryFields(input: LogInput): Promise<EntryFields> {
  if (input.source === 'recipe') {
    const { summary, entries, category } = await loadRecipeEntries(input.recipeId);
    const a = buildAnalysis(entries, { servings: summary.servings, category });
    if (a.items.length === 0) throw new ApiError(400, 'This recipe has no ingredients to measure.');
    return {
      name: summary.title.slice(0, 100),
      source: 'recipe',
      recipe: new Types.ObjectId(input.recipeId),
      portion: { amount: input.servings, unit: 'serving' },
      basis: a.perServing,
      nutrients: scaleNutrients(a.perServing, input.servings),
      coverage: coverageFraction(a.coverage.score),
    };
  }
  if (input.source === 'food') {
    const food = getFoodById(input.foodId);
    if (!food) throw new ApiError(404, 'Food not found');
    return {
      name: food.name,
      source: 'food',
      foodId: food.id,
      portion: { amount: input.grams, unit: 'g' },
      basis: food.per100g,
      nutrients: scaleNutrients(food.per100g, input.grams / 100),
    };
  }
  const basis: Nutrients = { ...ZERO_NUTRIENTS, ...input.nutrients };
  return {
    name: input.name,
    source: 'custom',
    portion: { amount: input.servings, unit: 'serving' },
    basis,
    nutrients: scaleNutrients(basis, input.servings),
  };
}

export function recomputeNutrients(basis: Nutrients, portion: INutritionLog['portion']): Nutrients {
  return scaleNutrients(basis, portion.unit === 'g' ? portion.amount / 100 : portion.amount);
}

export function toLogEntry(d: Pick<INutritionLog, '_id' | 'date' | 'meal' | 'source' | 'name' | 'recipe' | 'foodId' | 'portion' | 'nutrients' | 'coverage' | 'loggedAt'>): LogEntry {
  return {
    _id: String(d._id),
    date: d.date,
    meal: d.meal,
    source: d.source,
    name: d.name,
    recipe: d.recipe ? String(d.recipe) : undefined,
    foodId: d.foodId,
    portion: { amount: d.portion.amount, unit: d.portion.unit },
    nutrients: plainNutrients(d.nutrients),
    coverage: d.coverage,
    loggedAt: new Date(d.loggedAt).toISOString(),
  };
}

function plainNutrients(n: Nutrients): Nutrients {
  return {
    calories: n.calories ?? 0,
    protein: n.protein ?? 0,
    carbs: n.carbs ?? 0,
    fat: n.fat ?? 0,
    fiber: n.fiber ?? 0,
    sugar: n.sugar ?? 0,
    sodium: n.sodium ?? 0,
    saturatedFat: n.saturatedFat ?? 0,
    cholesterol: n.cholesterol ?? 0,
  };
}

const round1 = (n: Nutrients): Nutrients => {
  const r = (x: number) => Math.round(x * 10) / 10;
  return { calories: r(n.calories), protein: r(n.protein), carbs: r(n.carbs), fat: r(n.fat), fiber: r(n.fiber), sugar: r(n.sugar), sodium: r(n.sodium), saturatedFat: r(n.saturatedFat), cholesterol: r(n.cholesterol) };
};

export async function dayView(userId: string, date: string): Promise<DayView> {
  const [docs, { targets }] = await Promise.all([
    NutritionLog.find({ user: userId, date }).sort({ loggedAt: 1 }).limit(MAX_ENTRIES_PER_DAY).lean(),
    getUserTargets(userId),
  ]);
  const entries = docs.map(toLogEntry);
  let totals: Nutrients = { ...ZERO_NUTRIENTS };
  const byMeal = Object.fromEntries(MEALS.map((m) => [m, { ...ZERO_NUTRIENTS }])) as Record<Meal, Nutrients>;
  for (const e of entries) {
    totals = addNutrients(totals, e.nutrients);
    byMeal[e.meal] = addNutrients(byMeal[e.meal], e.nutrients);
  }
  return { date, entries, totals: round1(totals), byMeal, targets };
}

/** One `$group` over (date, meal), then zero-filled into `days` points with the moving average and stats. */
export async function rangeData(userId: string, end: string, days: number): Promise<{ series: RangeView['days']; targets: Targets; weightKg?: number; goal?: 'lose' | 'maintain' | 'gain' | 'muscle' }> {
  const start = addDays(end, -(days - 1));
  const [grouped, tg] = await Promise.all([
    NutritionLog.aggregate<{
      _id: { date: string; meal: Meal };
      count: number;
      calories: number;
      protein: number;
      carbs: number;
      fat: number;
      fiber: number;
      sugar: number;
      sodium: number;
      saturatedFat: number;
      cholesterol: number;
    }>([
      { $match: { user: new Types.ObjectId(userId), date: { $gte: start, $lte: end } } },
      {
        $group: {
          _id: { date: '$date', meal: '$meal' },
          count: { $sum: 1 },
          calories: { $sum: '$nutrients.calories' },
          protein: { $sum: '$nutrients.protein' },
          carbs: { $sum: '$nutrients.carbs' },
          fat: { $sum: '$nutrients.fat' },
          fiber: { $sum: '$nutrients.fiber' },
          sugar: { $sum: '$nutrients.sugar' },
          sodium: { $sum: '$nutrients.sodium' },
          saturatedFat: { $sum: '$nutrients.saturatedFat' },
          cholesterol: { $sum: '$nutrients.cholesterol' },
        },
      },
    ]),
    getUserTargets(userId),
  ]);
  const rows: RawDayRow[] = grouped.map((g) => ({
    date: g._id.date,
    meal: g._id.meal,
    count: g.count,
    nutrients: {
      calories: g.calories,
      protein: g.protein,
      carbs: g.carbs,
      fat: g.fat,
      fiber: g.fiber,
      sugar: g.sugar,
      sodium: g.sodium,
      saturatedFat: g.saturatedFat,
      cholesterol: g.cholesterol,
    },
  }));
  const filled = fillDays(rows, end, days).map((d) => ({ ...d, nutrients: round1(d.nutrients) }));
  return { series: buildSeries(filled, tg.targets.calories), targets: tg.targets, weightKg: tg.weightKg, goal: tg.goal };
}

export async function rangeView(userId: string, end: string, days: number): Promise<RangeView> {
  const { series, targets } = await rangeData(userId, end, days);
  return { days: series, stats: computeStats(series, targets.calories), targets };
}
