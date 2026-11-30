/**
 * Deterministic "Nutrition coach" rules - the always-available (and always-returned) half of the coach.
 * Input is the last <= 7 COMPLETED days (never today), so the output is stable all day. Pure, O(d).
 */
import type { CoachInsight, DayTotal, Goal, InsightSeverity } from '../types';
import { FIBRE_G_PER_1000_KCAL, WHO_SODIUM_LIMIT_MG } from '../data/daily-values';
import { ON_TARGET_HIGH, ON_TARGET_LOW } from './log-stats';

export const MIN_COACH_DAYS = 3;

export interface CoachInput {
  days: DayTotal[];
  calorieTarget: number;
  macroTargets: { proteinG: number; carbsG: number; fatG: number };
  weightKg?: number;
  goal?: Goal;
}

const ORDER: Record<InsightSeverity, number> = { warn: 0, info: 1, good: 2 };

export interface CoachAggregates {
  loggedDays: number;
  avgCalories: number;
  avgProtein: number;
  avgCarbs: number;
  avgFat: number;
  avgFiber: number;
  avgSodium: number;
  avgSugar: number;
  avgSatFat: number;
  dinnerSharePct: number;
  adherencePct: number;
  streak: number;
  underDays: number;
  overDays: number;
}

export function aggregate(input: CoachInput): CoachAggregates {
  const logged = input.days.filter((d) => d.logged);
  const n = logged.length || 1;
  const avg = (pick: (d: DayTotal) => number) => logged.reduce((s, d) => s + pick(d), 0) / n;
  const T = input.calorieTarget;
  const dinner = logged.reduce((s, d) => s + d.byMeal.dinner, 0);
  const all = logged.reduce((s, d) => s + d.nutrients.calories, 0);
  let on = 0;
  let under = 0;
  let over = 0;
  for (const d of logged) {
    const r = T > 0 ? d.nutrients.calories / T : 1;
    if (r < ON_TARGET_LOW) under++;
    else if (r > ON_TARGET_HIGH) over++;
    else on++;
  }
  let streak = 0;
  for (let i = input.days.length - 1; i >= 0 && input.days[i].logged; i--) streak++;
  return {
    loggedDays: logged.length,
    avgCalories: avg((d) => d.nutrients.calories),
    avgProtein: avg((d) => d.nutrients.protein),
    avgCarbs: avg((d) => d.nutrients.carbs),
    avgFat: avg((d) => d.nutrients.fat),
    avgFiber: avg((d) => d.nutrients.fiber),
    avgSodium: avg((d) => d.nutrients.sodium),
    avgSugar: avg((d) => d.nutrients.sugar),
    avgSatFat: avg((d) => d.nutrients.saturatedFat),
    dinnerSharePct: all > 0 ? (dinner / all) * 100 : 0,
    adherencePct: logged.length ? (on / logged.length) * 100 : 0,
    streak,
    underDays: under,
    overDays: over,
  };
}

export function coachRules(input: CoachInput): CoachInsight[] {
  const a = aggregate(input);
  const T = input.calorieTarget;
  const out: CoachInsight[] = [];
  const add = (id: string, severity: InsightSeverity, title: string, detail: string, nutrient?: string) =>
    out.push({ id, severity, title, detail, nutrient });

  if (a.loggedDays < MIN_COACH_DAYS) {
    return [
      {
        id: 'log_more',
        severity: 'info',
        title: 'Log a few more days to unlock insights',
        detail: `Your coach needs at least ${MIN_COACH_DAYS} logged days in the last week; you have ${a.loggedDays}.`,
      },
    ];
  }

  if (T > 0 && a.underDays >= 3) {
    add('under', 'warn', `Eating under target on ${a.underDays} days`, `Your average is ${Math.round(a.avgCalories)} kcal against a ${T} kcal target. Add a nutritious snack or a slightly bigger portion at your lightest meal.`, 'calories');
  } else if (T > 0 && a.avgCalories > 1.15 * T) {
    add('over', 'warn', 'Averaging above your calorie target', `About ${Math.round(a.avgCalories - T)} kcal a day above target. Smaller portions of the richest meal are the easiest fix.`, 'calories');
  }

  const proteinFloor = input.weightKg ? 0.8 * input.weightKg : 0;
  if (input.macroTargets.proteinG > 0 && (a.avgProtein < 0.85 * input.macroTargets.proteinG || a.avgProtein < proteinFloor)) {
    add('protein', 'warn', 'Protein is running low', `You average ${Math.round(a.avgProtein)} g a day against ${input.macroTargets.proteinG} g. Dal, paneer, curd, eggs, tofu or sprouts at each meal close the gap.`, 'protein');
  } else if (input.macroTargets.proteinG > 0 && a.avgProtein >= 0.95 * input.macroTargets.proteinG) {
    add('protein_ok', 'good', 'Protein is on point', `${Math.round(a.avgProtein)} g a day - right where your target is.`, 'protein');
  }

  const fibreTarget = (FIBRE_G_PER_1000_KCAL * a.avgCalories) / 1000;
  if (a.avgFiber < 0.7 * fibreTarget) {
    add('fibre', 'warn', 'Fibre is low', `${Math.round(a.avgFiber)} g a day versus about ${Math.round(fibreTarget)} g recommended. Add vegetables, whole grains, fruit or legumes.`, 'fiber');
  }

  if (a.avgSodium > WHO_SODIUM_LIMIT_MG) {
    add('sodium', 'warn', 'Sodium is above the WHO limit', `${Math.round(a.avgSodium)} mg a day (limit ${WHO_SODIUM_LIMIT_MG} mg). Pickles, papad, packaged snacks and extra salt add up quickly.`, 'sodium');
  }

  if (a.avgCalories > 0 && (a.avgSugar * 4) / a.avgCalories > 0.1) {
    add('sugar', 'info', 'Sugars are above 10% of calories', 'This counts all sugars, including fruit and milk - check sweet drinks and desserts first.', 'sugar');
  }

  if (a.avgCalories > 0 && (a.avgSatFat * 9) / a.avgCalories > 0.1) {
    add('satfat', 'warn', 'Saturated fat is high', 'Over 10% of calories. Swap some ghee, butter, cream or fried food for lighter options.', 'saturatedFat');
  }

  if (a.dinnerSharePct > 45) {
    add('dinner', 'info', 'Dinner carries most of your calories', `${Math.round(a.dinnerSharePct)}% of daily calories land at dinner. Shifting some to lunch usually helps energy and sleep.`);
  }

  if (a.loggedDays < 4) {
    add('log_more', 'info', 'Log more days for sharper advice', `Only ${a.loggedDays} of the last 7 days are logged.`);
  }
  if (a.streak >= 3) {
    add('streak', 'good', `${a.streak}-day logging streak`, 'Consistent logging is the single best predictor of hitting your goal. Keep it going.');
  }
  if (a.adherencePct >= 70) {
    add('adherence', 'good', 'Calories on target', `${Math.round(a.adherencePct)}% of your logged days were within 85-110% of your target.`, 'calories');
  }

  return out.sort((x, y) => ORDER[x.severity] - ORDER[y.severity]).slice(0, 3);
}

const bucket = (n: number, step: number) => Math.round(n / step) * step;

/**
 * Aggregates only, bucketed so the prompt (and the AiCache key) is identical all day:
 * no recipe titles, no custom entry names, no user name. `date` rolls the key over daily.
 */
export function bucketCoachInput(input: CoachInput, date: string) {
  const a = aggregate(input);
  return {
    date,
    windowDays: input.days.length,
    loggedDays: a.loggedDays,
    goal: input.goal ?? 'maintain',
    target: {
      calories: bucket(input.calorieTarget, 100),
      proteinG: bucket(input.macroTargets.proteinG, 10),
      carbsG: bucket(input.macroTargets.carbsG, 10),
      fatG: bucket(input.macroTargets.fatG, 10),
    },
    average: {
      calories: bucket(a.avgCalories, 100),
      proteinG: bucket(a.avgProtein, 10),
      carbsG: bucket(a.avgCarbs, 10),
      fatG: bucket(a.avgFat, 10),
      fiberG: bucket(a.avgFiber, 5),
      sodiumMg: bucket(a.avgSodium, 100),
      sugarG: bucket(a.avgSugar, 10),
    },
    adherencePct: bucket(a.adherencePct, 10),
    streakDays: a.streak,
    dinnerSharePct: bucket(a.dinnerSharePct, 10),
    daysUnderTarget: a.underDays,
    daysOverTarget: a.overDays,
  };
}
