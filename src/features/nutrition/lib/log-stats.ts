/**
 * Food-log statistics - pure, catalogue-free, O(d) over the days in the window.
 *
 *  fillDays      zero-fills a sparse `$group` result so charts get a continuous x axis
 *  sma7          7-day simple moving average of calories over LOGGED days in the trailing window (prefix sums)
 *  status        under (< 85 % of target) | on (85-110 %) | over (> 110 %) | none (nothing logged)
 *  adherence     on-target days / logged days
 *  streak        consecutive logged days ending today (or yesterday while today is still empty)
 */
import { addNutrients, roundNutrients, scaleNutrients, ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import type { Nutrients } from '@/lib/food/types';
import { MEALS, type DayStatus, type DayTotal, type LogStats, type Meal, type SeriesPoint } from '../types';
import { dayRange } from './dates';

export const ON_TARGET_LOW = 0.85;
export const ON_TARGET_HIGH = 1.1;

const zeroMeals = (): Record<Meal, number> => ({ breakfast: 0, lunch: 0, dinner: 0, snack: 0 });

export interface RawDayRow {
  date: string;
  meal: Meal;
  nutrients: Nutrients;
  count: number;
}

/** Fold per (date, meal) rows into one DayTotal per day of the window (missing days become empty). */
export function fillDays(rows: RawDayRow[], end: string, days: number): DayTotal[] {
  const byDay = new Map<string, DayTotal>();
  for (const date of dayRange(end, days)) {
    byDay.set(date, { date, nutrients: { ...ZERO_NUTRIENTS }, entryCount: 0, logged: false, byMeal: zeroMeals() });
  }
  for (const r of rows) {
    const d = byDay.get(r.date);
    if (!d || !MEALS.includes(r.meal)) continue;
    d.nutrients = addNutrients(d.nutrients, r.nutrients);
    d.entryCount += r.count;
    d.logged = d.entryCount > 0;
    d.byMeal[r.meal] += r.nutrients.calories;
  }
  return [...byDay.values()];
}

export function dayStatus(day: Pick<DayTotal, 'logged' | 'nutrients'>, target: number): DayStatus {
  if (!day.logged || target <= 0) return 'none';
  const ratio = day.nutrients.calories / target;
  return ratio < ON_TARGET_LOW ? 'under' : ratio > ON_TARGET_HIGH ? 'over' : 'on';
}

/** Decorate days with the 7-day moving average (over logged days) and the target status. */
export function buildSeries(days: DayTotal[], target: number): SeriesPoint[] {
  // prefix sums over logged days only
  const sum: number[] = [0];
  const cnt: number[] = [0];
  for (const d of days) {
    sum.push(sum[sum.length - 1] + (d.logged ? d.nutrients.calories : 0));
    cnt.push(cnt[cnt.length - 1] + (d.logged ? 1 : 0));
  }
  return days.map((d, i) => {
    const from = Math.max(0, i - 6);
    const n = cnt[i + 1] - cnt[from];
    return { ...d, sma7: n > 0 ? Math.round((sum[i + 1] - sum[from]) / n) : null, status: dayStatus(d, target) };
  });
}

export function computeStats(series: SeriesPoint[], target: number): LogStats {
  const logged = series.filter((d) => d.logged);
  const n = logged.length;
  const avg = (pick: (x: Nutrients) => number) => (n > 0 ? Math.round(logged.reduce((s, d) => s + pick(d.nutrients), 0) / n) : 0);

  let totalNutrients: Nutrients = { ...ZERO_NUTRIENTS };
  for (const d of logged) totalNutrients = addNutrients(totalNutrients, d.nutrients);
  const mean = n > 0 ? roundNutrients(scaleNutrients(totalNutrients, 1 / n), 1) : { ...ZERO_NUTRIENTS };
  const pK = mean.protein * 4;
  const cK = mean.carbs * 4;
  const fK = mean.fat * 9;
  const mk = pK + cK + fK;

  const onDays = logged.filter((d) => d.status === 'on').length;

  // streak: walk back from the last day; an empty LAST day does not break the streak (still being logged)
  let streak = 0;
  let i = series.length - 1;
  if (i >= 0 && !series[i].logged) i--;
  for (; i >= 0 && series[i].logged; i--) streak++;

  let best: LogStats['bestDay'] = null;
  let highest: LogStats['highestDay'] = null;
  for (const d of logged) {
    const cal = Math.round(d.nutrients.calories);
    if (!highest || cal > highest.calories) highest = { date: d.date, calories: cal };
    if (target > 0 && (!best || Math.abs(cal - target) < Math.abs(best.calories - target))) best = { date: d.date, calories: cal };
  }

  return {
    days: series.length,
    loggedDays: n,
    completeness: series.length ? Math.round((n / series.length) * 100) / 100 : 0,
    avgCalories: avg((x) => x.calories),
    avgProtein: avg((x) => x.protein),
    avgCarbs: avg((x) => x.carbs),
    avgFat: avg((x) => x.fat),
    avgFiber: avg((x) => x.fiber),
    avgSodium: avg((x) => x.sodium),
    adherencePct: n > 0 ? Math.round((onDays / n) * 100) : 0,
    streak,
    bestDay: best,
    highestDay: highest,
    macroSplit: mk > 0 ? { protein: Math.round((pK / mk) * 100), carbs: Math.round((cK / mk) * 100), fat: Math.round((fK / mk) * 100) } : { protein: 0, carbs: 0, fat: 0 },
  };
}
