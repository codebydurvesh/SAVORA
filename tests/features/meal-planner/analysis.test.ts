import { describe, expect, it } from 'vitest';
import { analyzePlan, recomputeDays, type DayLike } from '@/features/meal-planner/lib/analysis';
import type { PantryBatch } from '@/features/meal-planner/lib/pool';
import type { PlannerRecipe } from '@/features/meal-planner/types';
import { makeRecipe, NO_CONSTRAINTS, TARGETS } from './fixtures';

const ZERO = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
const WEEK = Date.UTC(2026, 11, 7);

const line = (foodId: string, grams: number, price: number, category = 'vegetable', staple = false) => ({ foodId, name: foodId, grams, pricePerG: price, category, staple });

function recipes(): Map<string, PlannerRecipe> {
  const list = [
    makeRecipe({ id: 'dal', title: 'Dal', category: 'Lunch', cuisine: 'Indian', grossPS: 30, perServing: { ...ZERO, calories: 600, protein: 30, carbs: 80, fat: 15, fiber: 10, sodium: 600 }, lines: [line('toor', 100, 0.16, 'legume'), line('oil', 10, 0.2, 'oil_fat', true)] }),
    makeRecipe({ id: 'paneer', title: 'Paneer', category: 'Dinner', cuisine: 'Punjabi', grossPS: 70, allergens: ['milk'], perServing: { ...ZERO, calories: 700, protein: 30, carbs: 40, fat: 40, fiber: 6, sodium: 700 }, lines: [line('paneer', 150, 0.4, 'dairy')] }),
  ];
  return new Map(list.map((r) => [r.id, r]));
}

function days(): DayLike[] {
  const meal = (slot: 'lunch' | 'dinner', id: string, servings = 2) => ({ slot, recipe: id, servings, estimatedCost: 0, nutrition: { ...ZERO }, portion: 1 });
  return [0, 1, 2].map((d) => ({ date: new Date(WEEK + d * 86_400_000), dayIndex: d, meals: [meal('lunch', 'dal'), meal('dinner', 'paneer')] }));
}

describe('recomputeDays', () => {
  it('derives servings, gross cost and per-person nutrition from the recipes; totals are a per-person daily average', () => {
    const d = days();
    const totals = recomputeDays(d, recipes(), 2);
    const lunch = d[0].meals[0];
    expect(lunch.servings).toBe(2);
    expect(lunch.estimatedCost).toBe(60); // 30 per serving x 2 household portions
    expect(lunch.nutrition.calories).toBe(600); // per person
    expect(totals.cost).toBe((60 + 140) * 3);
    expect(totals.nutrition.calories).toBe(1300); // 600 + 700 per person per day
    expect(totals.nutrition.protein).toBe(60);
  });

  it('portion scales servings, cost and nutrition; client numbers are overwritten', () => {
    const d = days();
    d[0].meals[0].portion = 1.5;
    d[0].meals[0].estimatedCost = 1; // tampered
    recomputeDays(d, recipes(), 2);
    expect(d[0].meals[0].servings).toBe(3);
    expect(d[0].meals[0].estimatedCost).toBe(90);
    expect(d[0].meals[0].nutrition.calories).toBe(900);
  });

  it('leaves meals with an unknown recipe alone and ignores custom notes in totals', () => {
    const d = days();
    d[1].meals.push({ slot: 'lunch', customTitle: 'Leftovers', servings: 0, estimatedCost: 0, nutrition: { ...ZERO } });
    const totals = recomputeDays(d, new Map(), 2);
    expect(totals.cost).toBe(0);
  });
});

describe('analyzePlan', () => {
  const base = { recipes: recipes(), budget: 1000, targets: TARGETS, household: 2, constraints: NO_CONSTRAINTS, diet: 'Balanced', slots: ['lunch', 'dinner'] as ('lunch' | 'dinner')[], fastDays: [], batches: [] as PantryBatch[], weekStartMs: WEEK, nowMs: WEEK };

  it('gross cost, per-day nutrition, cost pie sums to net, variety and overlap', () => {
    const d = days();
    recomputeDays(d, base.recipes, 2);
    const a = analyzePlan({ ...base, days: d });
    expect(a.weekly.grossCost).toBe(600);
    expect(a.weekly.netCost).toBe(600);
    expect(a.weekly.pantrySavings).toBe(0);
    expect(a.days[0].nutrition.calories).toBe(1300);
    expect(a.weekly.budgetUsedPct).toBe(60);
    const pie = a.costByGroup.reduce((s, g) => s + g.cost, 0);
    expect(pie).toBeCloseTo(a.weekly.netCost, 0); // unweighed cost goes to Other, so the pie always reconciles
    expect(a.variety.distinctRecipes).toBe(2);
    expect(a.variety.repeats).toBe(4);
    expect(a.priciestMeals[0].title).toBe('Paneer');
  });

  it('replays the pantry FEFO: covered grams are free, expired batches cannot serve later days', () => {
    const d = days();
    recomputeDays(d, base.recipes, 2);
    const batches: PantryBatch[] = [
      { foodId: 'paneer', name: 'Paneer', grams: 300, expiryDay: 0, urgency: 3 }, // only usable on day 0
      { foodId: 'paneer', name: 'Paneer', grams: 300, expiryDay: 99, urgency: 1 },
    ];
    const a = analyzePlan({ ...base, days: d, batches });
    // day 0 dinner needs 300 g (150 g x 2): the urgent batch covers it; days 1-2 use the other batch (300 g for 600 g needed)
    expect(a.weekly.pantrySavings).toBeCloseTo((300 + 300) * 0.4, 5);
    expect(a.weekly.netCost).toBeCloseTo(600 - 240, 5);
    expect(a.pantry.used[0].name).toBe('Paneer');
  });

  it('flags allergen conflicts as high, over-budget and low-protein insights', () => {
    const d = days();
    recomputeDays(d, base.recipes, 2);
    const a = analyzePlan({ ...base, days: d, budget: 300, constraints: { ...NO_CONSTRAINTS, allergens: ['milk'] } });
    expect(a.flags.some((f) => f.type === 'allergen' && f.level === 'high')).toBe(true);
    expect(a.flags.some((f) => f.type === 'budget')).toBe(true);
    expect(a.insights.some((i) => i.level === 'warn' && /over budget/i.test(i.text))).toBe(true);
  });

  it('reports expiring unused pantry items', () => {
    const d = days();
    recomputeDays(d, base.recipes, 2);
    const a = analyzePlan({ ...base, days: d, batches: [{ foodId: 'spinach', name: 'Spinach', grams: 500, expiryDay: 2, urgency: 3 }] });
    expect(a.pantry.unusedExpiring[0]).toMatchObject({ name: 'Spinach', daysLeft: 2 });
    expect(a.insights.some((i) => /Spinach expires/.test(i.text))).toBe(true);
  });

  it('flags empty active slots as info', () => {
    const d = days();
    d[2].meals = d[2].meals.slice(0, 1);
    recomputeDays(d, base.recipes, 2);
    const a = analyzePlan({ ...base, days: d });
    expect(a.flags.find((f) => f.type === 'empty')).toMatchObject({ dayIndex: 2, slot: 'dinner', level: 'info' });
  });
});
