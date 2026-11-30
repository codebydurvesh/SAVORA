/**
 * Plan accounting (pure): re-derives every meal's cost / nutrition from its recipe, computes totals, and builds
 * the analysis shown in the UI (net cost after pantry with a FEFO replay, per-day nutrition, cost pie, flags and
 * rule-based insights). Nothing here trusts client-supplied numbers.
 */
import {
  COST_GROUPS,
  COST_GROUP_ORDER,
  DAY_SHORT,
  SLOT_ORDER,
  layoutFor,
  type PlannerDiet,
  type Slot,
  type Targets,
} from './config';
import type { PantryBatch } from './pool';
import type { DayAnalysis, PlanAnalysis, PlanFlag, PlanInsight, PlannerRecipe, Constraints } from '../types';
import type { Nutrients } from '@/lib/food';

const ZERO: Nutrients = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
const NKEYS = Object.keys(ZERO) as (keyof Nutrients)[];
const DAY_MS = 86_400_000;
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (x: number, t: number) => (t > 0 ? Math.round((x / t) * 100) : 0);

export interface MealLike {
  slot: Slot;
  recipe?: unknown;
  customTitle?: string;
  servings: number;
  estimatedCost: number;
  nutrition: Nutrients;
  portion?: number;
  locked?: boolean;
  source?: string;
}
export interface DayLike {
  date: Date | string;
  dayIndex: number;
  fasting?: boolean;
  meals: MealLike[];
}

export const recipeIdOf = (m: MealLike): string | null => {
  const r = m.recipe as { _id?: unknown } | string | null | undefined;
  if (!r) return null;
  if (typeof r === 'object' && '_id' in r && r._id) return String(r._id);
  return String(r);
};

const scaleN = (n: Nutrients, f: number): Nutrients => {
  const out = { ...ZERO };
  for (const k of NKEYS) out[k] = r1((Number(n[k]) || 0) * f);
  return out;
};
const addN = (a: Nutrients, b: Nutrients): Nutrients => {
  const out = { ...ZERO };
  for (const k of NKEYS) out[k] = (Number(a[k]) || 0) + (Number(b[k]) || 0);
  return out;
};

/**
 * Rewrites servings / cost / nutrition of every recipe meal from the recipes (household portions, gross list
 * price, per-person nutrition). Meals whose recipe is unknown are left untouched. Returns totals.
 */
export function recomputeDays(
  days: DayLike[],
  recipes: Map<string, PlannerRecipe>,
  household: number
): { cost: number; nutrition: Nutrients } {
  let cost = 0;
  let nutrition = { ...ZERO };
  let dayCount = 0;
  for (const day of days) {
    let hasMeal = false;
    for (const m of day.meals) {
      const id = recipeIdOf(m);
      const rec = id ? recipes.get(id) : undefined;
      if (rec) {
        const portion = Math.min(4, Math.max(0.25, Number(m.portion) || (Number(m.servings) > 0 ? Number(m.servings) / household : 1)));
        m.portion = r2(portion);
        m.servings = r2(household * portion);
        m.estimatedCost = r2(rec.grossPS * m.servings);
        m.nutrition = scaleN(rec.perServing, portion);
      }
      if (id) {
        cost += Number(m.estimatedCost) || 0;
        nutrition = addN(nutrition, m.nutrition);
        hasMeal = true;
      }
    }
    if (hasMeal) dayCount++;
  }
  return { cost: r2(cost), nutrition: scaleN(nutrition, dayCount > 0 ? 1 / dayCount : 0) };
}

export interface AnalyzeInput {
  days: DayLike[];
  recipes: Map<string, PlannerRecipe>;
  budget: number;
  targets: Targets;
  household: number;
  constraints: Constraints;
  diet: PlannerDiet | string;
  slots: Slot[];
  fastDays: number[];
  batches: PantryBatch[];
  weekStartMs: number;
  nowMs?: number;
}

export function analyzePlan(input: AnalyzeInput): PlanAnalysis {
  const { days, recipes, targets } = input;
  const diet = (input.diet as PlannerDiet) ?? 'Balanced';
  const layout = layoutFor(diet, input.slots.length ? input.slots : ['breakfast', 'lunch', 'dinner'], input.fastDays, targets.calories);
  const nowMs = input.nowMs ?? Date.now();
  const todayIdx = Math.max(0, Math.floor((nowMs - input.weekStartMs) / DAY_MS));

  // ---- chronological FEFO replay: net cost, pantry use, cost by category ----
  const batches = input.batches.map((b) => ({ ...b, left: b.grams }));
  const byFood = new Map<string, typeof batches>();
  for (const b of batches) (byFood.get(b.foodId) ?? byFood.set(b.foodId, []).get(b.foodId)!).push(b);
  const catNet = new Map<string, number>();
  const used = new Map<string, number>();
  const dayStats: DayAnalysis[] = [];
  const mealNet: { dayIndex: number; slot: Slot; title: string; cost: number }[] = [];
  const foodUses = new Map<string, { name: string; meals: number }>();
  let distinctFoodUses = 0;
  let nonStapleUses = 0;
  const seenFoods = new Set<string>();

  let gross = 0;
  let savings = 0;
  const sortedDays = [...days].sort((a, b) => a.dayIndex - b.dayIndex);
  for (const day of sortedDays) {
    const meals = [...day.meals].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
    let dayNut = { ...ZERO };
    let dayGross = 0;
    let dayNet = 0;
    const slotKcal = { breakfast: 0, lunch: 0, snack: 0, dinner: 0 } as Record<Slot, number>;
    for (const m of meals) {
      const id = recipeIdOf(m);
      const rec = id ? recipes.get(id) : undefined;
      const g = Number(m.estimatedCost) || 0;
      let sav = 0;
      if (rec) {
        const factor = Number(m.servings) || 0; // household portions x the recipe's per-serving lines
        for (const line of rec.lines) {
          const grams = line.grams * factor;
          let need = grams;
          const bs = byFood.get(line.foodId);
          if (bs) {
            for (const b of bs) {
              if (need <= 1e-9) break;
              if (b.expiryDay < day.dayIndex || b.left <= 0) continue;
              const take = Math.min(b.left, need);
              b.left -= take;
              need -= take;
              sav += take * line.pricePerG;
              used.set(b.name, (used.get(b.name) ?? 0) + take);
            }
          }
          const lineNet = need * line.pricePerG;
          const group = COST_GROUPS[line.category] ?? 'Other';
          catNet.set(group, (catNet.get(group) ?? 0) + lineNet);
          if (!line.staple) {
            nonStapleUses++;
            if (!seenFoods.has(line.foodId)) {
              seenFoods.add(line.foodId);
              distinctFoodUses++;
            }
            const u = foodUses.get(line.foodId) ?? { name: line.name, meals: 0 };
            u.meals++;
            foodUses.set(line.foodId, u);
          }
        }
      }
      sav = Math.min(sav, g);
      const net = g - sav;
      gross += g;
      savings += sav;
      dayGross += g;
      dayNet += net;
      if (id) {
        dayNut = addN(dayNut, m.nutrition);
        slotKcal[m.slot] += Number(m.nutrition?.calories) || 0;
        mealNet.push({ dayIndex: day.dayIndex, slot: m.slot, title: rec?.title ?? m.customTitle ?? 'Meal', cost: r2(g) });
      }
    }
    const f = layout.dayFactor[day.dayIndex] ?? 1;
    dayStats.push({
      dayIndex: day.dayIndex,
      date: new Date(day.date).toISOString().slice(0, 10),
      fasting: Boolean(day.fasting) || Boolean(layout.fasting[day.dayIndex]),
      nutrition: scaleN(dayNut, 1),
      target: { calories: Math.round(targets.calories * f), protein: Math.round(targets.protein * f), carbs: Math.round(targets.carbs * f), fat: Math.round(targets.fat * f) },
      slotKcal,
      gross: r2(dayGross),
      net: r2(dayNet),
    });
  }

  const netCost = r2(Math.max(0, gross - savings));
  const activeDays = dayStats.filter((d) => d.nutrition.calories > 0);
  const n = Math.max(1, activeDays.length);
  const avg = scaleN(activeDays.reduce((a, d) => addN(a, d.nutrition), { ...ZERO }), 1 / n);
  const tgtAvg = {
    calories: activeDays.reduce((s, d) => s + d.target.calories, 0) / n,
    protein: activeDays.reduce((s, d) => s + d.target.protein, 0) / n,
    carbs: activeDays.reduce((s, d) => s + d.target.carbs, 0) / n,
    fat: activeDays.reduce((s, d) => s + d.target.fat, 0) / n,
  };
  // costs that are not tied to a weighed ingredient line (estimated pinches, unweighed items) go to "Other" so the pie reconciles with the net cost
  const assigned = [...catNet.values()].reduce((a, b) => a + b, 0);
  if (netCost - assigned > 0.5) catNet.set('Other', (catNet.get('Other') ?? 0) + (netCost - assigned));
  const totalNet = [...catNet.values()].reduce((a, b) => a + b, 0) || 1;
  const costByGroup = COST_GROUP_ORDER.map((group) => ({ group, cost: r2(catNet.get(group) ?? 0), pct: Math.round(((catNet.get(group) ?? 0) / totalNet) * 100) })).filter((g) => g.cost > 0);

  // ---- variety / overlap ----
  const mealRecipes: { id: string; cuisine: string; day: number }[] = [];
  for (const day of sortedDays) for (const m of day.meals) {
    const id = recipeIdOf(m);
    const rec = id ? recipes.get(id) : undefined;
    if (id && rec) mealRecipes.push({ id, cuisine: rec.cuisine, day: day.dayIndex });
  }
  const distinctRecipes = new Set(mealRecipes.map((m) => m.id)).size;
  const cuisines = new Set(mealRecipes.map((m) => m.cuisine).filter(Boolean)).size;
  const repeats = Math.max(0, mealRecipes.length - distinctRecipes);
  let adjacent = 0;
  const lastDay = new Map<string, number>();
  for (const m of mealRecipes) {
    if (lastDay.has(m.id) && m.day - (lastDay.get(m.id) as number) <= 2) adjacent++;
    lastDay.set(m.id, m.day);
  }
  const total = Math.max(1, mealRecipes.length);
  const varietyScore = Math.round(100 * (0.5 * (distinctRecipes / total) + 0.3 * Math.min(1, cuisines / 4) + 0.2 * (1 - adjacent / total)));
  const overlapRatio = nonStapleUses > 0 ? r2(1 - distinctFoodUses / nonStapleUses) : 0;
  const sharedFoods = [...foodUses.values()].filter((u) => u.meals >= 3).sort((a, b) => b.meals - a.meals).slice(0, 5).map((u) => u.name);

  // ---- pantry ----
  const usedList = [...used.entries()].map(([name, grams]) => ({ name, grams: Math.round(grams) })).sort((a, b) => b.grams - a.grams);
  const unusedExpiring = batches
    .filter((b) => b.left > 0.5 * b.grams && b.expiryDay - todayIdx <= 4 && b.expiryDay >= todayIdx)
    .map((b) => ({ name: b.name, daysLeft: Math.max(0, b.expiryDay - todayIdx) }))
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, 6);

  // ---- flags ----
  const flags: PlanFlag[] = [];
  const allergens = new Set(input.constraints.allergens);
  for (const day of sortedDays) {
    for (const m of day.meals) {
      const id = recipeIdOf(m);
      const rec = id ? recipes.get(id) : undefined;
      if (!rec) continue;
      const hit = rec.allergens.filter((a) => allergens.has(a));
      if (hit.length) flags.push({ level: 'high', type: 'allergen', dayIndex: day.dayIndex, slot: m.slot, message: `${rec.title} contains ${hit.join(', ')} - on your allergen list.` });
      if (input.constraints.dietType !== 'none' && !rec.dietTags.includes(input.constraints.dietType)) {
        flags.push({ level: 'high', type: 'diet', dayIndex: day.dayIndex, slot: m.slot, message: `${rec.title} is not ${input.constraints.dietType.replace('_', ' ')}.` });
      } else if (diet === 'Vegan' && !rec.dietTags.includes('vegan')) {
        flags.push({ level: 'warn', type: 'diet', dayIndex: day.dayIndex, slot: m.slot, message: `${rec.title} is not vegan.` });
      }
      if (rec.coverage < 0.6) flags.push({ level: 'warn', type: 'data', dayIndex: day.dayIndex, slot: m.slot, message: `${rec.title} has incomplete nutrition data.` });
    }
  }
  if (input.budget > 0 && netCost > input.budget) flags.push({ level: 'warn', type: 'budget', message: `The plan costs about Rs ${Math.round(netCost)}, Rs ${Math.round(netCost - input.budget)} over your Rs ${Math.round(input.budget)} budget.` });
  for (const day of sortedDays) {
    const active = layout.daySlots[day.dayIndex] ?? [];
    for (const s of active) {
      if (!day.meals.some((m) => m.slot === s && (recipeIdOf(m) || m.customTitle))) {
        flags.push({ level: 'info', type: 'empty', dayIndex: day.dayIndex, slot: s, message: `${DAY_SHORT[day.dayIndex]} ${s} is empty.` });
      }
    }
  }

  // ---- insights ----
  const insights: PlanInsight[] = [];
  const lowProtein = activeDays.filter((d) => d.nutrition.protein < d.target.protein * 0.85).map((d) => DAY_SHORT[d.dayIndex]);
  if (activeDays.length && lowProtein.length >= 2) insights.push({ level: 'warn', text: `Protein is more than 15% under target on ${lowProtein.join(', ')}. Try a paneer, dal or egg dish there.` });
  const kcalPct = pct(avg.calories, tgtAvg.calories);
  if (activeDays.length && kcalPct >= 92 && kcalPct <= 108) insights.push({ level: 'good', text: `Calories average ${Math.round(avg.calories)} kcal a day, ${kcalPct}% of your target.` });
  else if (activeDays.length) insights.push({ level: 'warn', text: `Calories average ${Math.round(avg.calories)} kcal a day, ${kcalPct}% of your target of ${Math.round(tgtAvg.calories)}.` });
  if (input.budget > 0 && gross > 0) {
    if (netCost <= input.budget) insights.push({ level: 'good', text: `About Rs ${Math.round(input.budget - netCost)} under budget (Rs ${Math.round(netCost)} of Rs ${Math.round(input.budget)}).` });
    else insights.push({ level: 'warn', text: `Over budget by about Rs ${Math.round(netCost - input.budget)}. Re-optimise with the Savings priority or swap the priciest meals.` });
  }
  if (mealNet.length) {
    const top = [...mealNet].sort((a, b) => b.cost - a.cost)[0];
    insights.push({ level: 'info', text: `${top.title} (${DAY_SHORT[top.dayIndex]} ${top.slot}) is your priciest meal at Rs ${Math.round(top.cost)}.` });
  }
  if (savings > 1) insights.push({ level: 'good', text: `Your pantry covers about Rs ${Math.round(savings)} of this plan.` });
  for (const u of unusedExpiring.slice(0, 2)) insights.push({ level: 'warn', text: `${u.name} expires in ${u.daysLeft} day${u.daysLeft === 1 ? '' : 's'} and is barely used in this plan.` });
  if (avg.fiber > 0 && avg.fiber < 20) insights.push({ level: 'info', text: `Fibre averages ${Math.round(avg.fiber)} g a day; add more dal, vegetables or whole grains.` });
  const highSodium = activeDays.filter((d) => d.nutrition.sodium > 2500).length;
  if (highSodium >= 2) insights.push({ level: 'info', text: `Sodium is above 2,500 mg on ${highSodium} days.` });
  if (repeats >= 5) insights.push({ level: 'info', text: `${repeats} meals repeat an earlier recipe. A bigger recipe pool (or fewer filters) adds variety.` });

  return {
    days: dayStats,
    weekly: {
      grossCost: r2(gross),
      netCost,
      pantrySavings: r2(savings),
      budget: input.budget,
      budgetUsedPct: input.budget > 0 ? Math.round((netCost / input.budget) * 100) : 0,
      avgNutrition: avg,
      targetPct: {
        calories: pct(avg.calories, tgtAvg.calories),
        protein: pct(avg.protein, tgtAvg.protein),
        carbs: pct(avg.carbs, tgtAvg.carbs),
        fat: pct(avg.fat, tgtAvg.fat),
        fiber: pct(avg.fiber, 25),
      },
      sodiumPct: pct(avg.sodium, 2300),
      mealCount: mealRecipes.length,
    },
    costByGroup,
    priciestMeals: [...mealNet].sort((a, b) => b.cost - a.cost).slice(0, 5),
    variety: { distinctRecipes, repeats, cuisines, score: varietyScore },
    overlap: { ratio: overlapRatio, sharedFoods },
    pantry: { used: usedList, unusedExpiring },
    flags,
    insights: insights.slice(0, 7),
    asOf: new Date(nowMs).toISOString(),
  };
}
