import * as React from 'react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// guests: the recipe-page slot asks them to log in (the logged-in picker is covered by the API tests)
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));

import AnalyticsTabs from '@/features/meal-planner/components/AnalyticsTabs';
import BudgetGauge from '@/features/meal-planner/components/BudgetGauge';
import RecipeDetailSlot from '@/features/meal-planner/components/RecipeDetailSlot';
import PlanToolbar from '@/features/meal-planner/components/PlanToolbar';
import SettingsPanel from '@/features/meal-planner/components/SettingsPanel';
import WeekGrid from '@/features/meal-planner/components/WeekGrid';
import { todayIndexOf } from '@/features/meal-planner/hooks/useMealPlanner';
import { SLOT_ORDER } from '@/features/meal-planner/lib/config';
import { defaultForm, formFromPlan, toGenerateInput } from '@/features/meal-planner/lib/form';
import { budgetTone, inr } from '@/features/meal-planner/lib/format';
import type { PlanView } from '@/features/meal-planner/types';
import { DEFAULT_TEST_PROFILE } from '../../helpers';

// vitest's esbuild uses the classic JSX transform (tsconfig jsx = preserve), so components expect a global React.
(globalThis as unknown as { React: typeof React }).React = React;

const Z = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };

function plan(overrides: Partial<PlanView> = {}): PlanView {
  const meal = (slot: 'breakfast' | 'lunch' | 'dinner', title: string, locked = false) => ({
    slot,
    recipe: { _id: `id-${title}`, title, image: { url: 'https://images.pexels.com/photos/1/x.jpeg' }, category: 'Lunch', cuisine: 'Indian' },
    servings: 2,
    estimatedCost: 80,
    nutrition: { ...Z, calories: 600 },
    portion: 1,
    locked,
    source: 'optimizer' as const,
  });
  const days = Array.from({ length: 7 }, (_, d) => ({
    date: new Date(Date.UTC(2026, 11, 7 + d)).toISOString(),
    dayIndex: d,
    fasting: d === 1,
    meals: [meal('breakfast', `Poha ${d}`), meal('lunch', `Dal ${d}`, d === 0), ...(d === 2 ? [] : [meal('dinner', `Khichdi ${d}`)])],
  }));
  days[3].meals[0] = { slot: 'breakfast', customTitle: 'Fasting window - water, black coffee', servings: 0, estimatedCost: 0, nutrition: Z, portion: 1, locked: false, source: 'optimizer' } as never;
  return {
    _id: 'p1',
    name: 'Demo week',
    weekStart: '2026-12-07T00:00:00.000Z',
    dietType: 'Balanced',
    budget: { weekly: 2500, currency: 'INR' },
    targets: { calories: 1900, protein: 95, carbs: 240, fat: 55 },
    days,
    totals: { cost: 1700, nutrition: Z },
    generatedBy: 'optimizer',
    status: 'active',
    settings: { householdSize: 2, slots: ['breakfast', 'lunch', 'dinner'], priority: 'balanced', usePantry: true, fastDays: [], constraints: { dietType: 'vegetarian', allergens: ['peanuts'], dislikes: ['mushroom'] }, mode: 'optimizer' },
    optimizer: { seed: 42, seedNonce: 0, engine: 'rules', algorithm: 'sa', iterations: 12000, restarts: 3, accepted: 9000, elapsedMs: 210, truncated: false, initialJ: 0.5, finalJ: 0.1, trace: [0.5, 0.3, 0.1], t0: 0.2, components: { before: { nutrition: 0.2 }, after: { nutrition: 0.05 } } },
    analysis: {
      days: days.map((d) => ({ dayIndex: d.dayIndex, date: d.date.slice(0, 10), fasting: Boolean(d.fasting), nutrition: { ...Z, calories: 1800, protein: 80 }, target: { calories: 1900, protein: 95, carbs: 240, fat: 55 }, slotKcal: { breakfast: 400, lunch: 700, snack: 0, dinner: 700 }, gross: 240, net: 240 })),
      weekly: { grossCost: 1700, netCost: 1500, pantrySavings: 200, budget: 2500, budgetUsedPct: 60, avgNutrition: { ...Z, calories: 1800, protein: 80 }, targetPct: { calories: 95, protein: 84, carbs: 100, fat: 100, fiber: 120 }, sodiumPct: 80, mealCount: 20 },
      costByGroup: [{ group: 'Produce', cost: 500, pct: 33 }],
      priciestMeals: [],
      variety: { distinctRecipes: 18, repeats: 2, cuisines: 4, score: 88 },
      overlap: { ratio: 0.3, sharedFoods: ['onion'] },
      pantry: { used: [], unusedExpiring: [{ name: 'Spinach', daysLeft: 2 }] },
      flags: [{ level: 'high', type: 'allergen', message: 'Peanut Chikki contains peanuts - on your allergen list.' }],
      insights: [{ level: 'good', text: 'About Rs 1000 under budget.' }, { level: 'warn', text: 'Protein is low on Tue.' }],
      asOf: new Date().toISOString(),
    },
    ...overrides,
  };
}

const noop = () => undefined;
const actions = { onSwap: noop, onToggleLock: noop, onRegenerate: noop, onRemove: noop, busy: false };
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('BudgetGauge', () => {
  it('shows net vs budget with an accessible meter and the right tone', () => {
    const good = html(h(BudgetGauge, { net: 1500, gross: 1700, budget: 2500, savings: 200 }));
    expect(good).toContain('role="meter"');
    expect(good).toContain('aria-valuenow="1500"');
    expect(good).toContain('60% of budget used');
    expect(good).toContain('#476647');
    expect(good).toContain('pantry covers');
    expect(html(h(BudgetGauge, { net: 2300, gross: 2300, budget: 2500, savings: 0 }))).toContain('#d97706');
    const over = html(h(BudgetGauge, { net: 3000, gross: 3000, budget: 2500, savings: 0 }));
    expect(over).toContain('#b91c1c');
    expect(over).toContain('20% over budget');
  });

  it('tones: green < 85, amber 85-100, red > 100', () => {
    expect([budgetTone(50), budgetTone(85), budgetTone(100), budgetTone(101)]).toEqual(['good', 'warn', 'warn', 'bad']);
    expect(inr(1234.4)).toBe('₹1,234');
  });
});

describe('WeekGrid', () => {
  it('renders 7 days, meals, locks, light days, notes and add buttons (desktop grid + mobile day tabs)', () => {
    const out = html(h(WeekGrid, { plan: plan(), todayIndex: 2, actions }));
    for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) expect(out).toContain(d);
    expect(out).toContain('Poha 0');
    expect(out).toContain('Khichdi 6');
    expect(out).toContain('Unlock meal'); // Monday lunch is locked
    expect(out).toContain('Lock meal');
    expect(out).toContain('light day'); // Tuesday fasting
    expect(out).toContain('Fasting window - water, black coffee');
    expect(out).toContain('Add a meal'); // Wednesday dinner is empty
    expect((out.match(/role="tab"/g) ?? []).length).toBe(7); // mobile day selector
    expect(out).toContain('href="/recipes/id-Poha 0"');
  });

  it('only shows the slots that the plan uses (snack row appears with a 4-meal plan)', () => {
    const p = plan();
    expect(html(h(WeekGrid, { plan: p, todayIndex: -1, actions }))).not.toContain('>Snack<');
    p.settings = { ...p.settings!, slots: ['breakfast', 'lunch', 'snack', 'dinner'] };
    expect(html(h(WeekGrid, { plan: p, todayIndex: -1, actions }))).toContain('Snack');
    expect(SLOT_ORDER).toHaveLength(4);
  });
});

describe('SettingsPanel', () => {
  const base = { onChange: noop, onGenerate: noop, onReoptimize: noop, busy: false, hasPlan: false, lockedCount: 0, feasibility: null };
  const form = defaultForm({ ...DEFAULT_TEST_PROFILE, weeklyBudget: 2500, householdSize: 2, dietType: 'vegetarian', allergens: ['peanuts'] } as never, '2026-12-09');

  it('has the five original diet types, budget, household, filters and the generate button', () => {
    const out = html(h(SettingsPanel, { ...base, form }));
    for (const d of ['Balanced', 'Keto', 'Vegan', 'Intermittent', 'Fasting']) expect(out).toContain(d);
    expect(out).toContain('value="2500"');
    expect(out).toContain('2 people');
    expect(out).toContain('peanuts');
    expect(out).toContain('Generate plan');
    expect(out).not.toContain('Re-optimise unlocked');
    expect(form.weekStart).toBe('2026-12-07');
  });

  it('shows re-optimise with the lock count, the fasting disclaimer, the AI theme box and the budget hint', () => {
    const out = html(
      h(SettingsPanel, {
        ...base,
        form: { ...form, dietType: 'Fasting', mode: 'ai', budget: 900 },
        hasPlan: true,
        lockedCount: 3,
        feasibility: { status: 'over_budget', lowerBound: 1000, achievableMin: 1800, recommendedBudget: 2100, poolBySlot: { breakfast: 5, lunch: 5, snack: 5, dinner: 5 }, warnings: [] },
      })
    );
    expect(out).toContain('Re-optimise unlocked (3 locked)');
    expect(out).toContain('not medical advice');
    expect(out).toContain('cosy South Indian week');
    expect(out).toContain('Use ₹2,100');
  });
});

describe('PlanToolbar + AnalyticsTabs', () => {
  it('toolbar: saved plans, active badge and the export-to-shopping-list button', () => {
    const summaries = [{ _id: 'p1', name: 'Demo week', weekStart: '2026-12-07T00:00:00Z', dietType: 'Balanced', status: 'active' as const, generatedBy: 'optimizer', budget: { weekly: 2500, currency: 'INR' as const }, totals: { cost: 1, nutrition: Z } }];
    const out = html(h(PlanToolbar, { plans: summaries, plan: plan(), onSelect: noop, onActivate: noop, onArchive: noop, onDelete: noop, onRename: noop, onExport: noop, busy: false, exporting: false }));
    expect(out).toContain('Export to shopping list');
    expect(out).toContain('Active plan');
    expect(out).toContain('Smart rules');
    expect(out).toContain('Demo week');
    expect(out).not.toContain('Set active'); // already active
  });

  it('analytics overview lists insights, the allergen alert and expiring pantry chips', () => {
    const out = html(h(AnalyticsTabs, { plan: plan(), onReroll: noop, busy: false }));
    expect(out).toContain('About Rs 1000 under budget');
    expect(out).toContain('role="alert"');
    expect(out).toContain('Peanut Chikki contains peanuts');
    expect(out).toContain('Spinach - 2d');
    expect(out).toContain('Variety score');
  });
});

describe('form helpers', () => {
  const profile = { ...DEFAULT_TEST_PROFILE, weeklyBudget: 2500, householdSize: 2, dietType: 'vegetarian', allergens: ['peanuts'], dislikedIngredients: ['mushroom'], dailyCalorieTarget: 1900, macroTargets: { proteinG: 95, carbsG: 240, fatG: 55 } } as never;

  it('defaultForm pulls budget, household, allergens and dislikes from the profile', () => {
    const f = defaultForm(profile, '2026-12-09');
    expect(f).toMatchObject({ budget: 2500, householdSize: 2, calories: 1900, dietFilter: 'vegetarian', allergens: ['peanuts'], dislikes: ['mushroom'], weekStart: '2026-12-07' });
  });

  it('toGenerateInput builds a valid request (targets from the profile, snack slot, theme only in AI mode)', () => {
    const f = defaultForm(profile, '2026-12-09');
    const input = toGenerateInput({ ...f, snack: true, mode: 'ai', theme: ' cosy week ', maxCook: 30 }, profile);
    expect(input.targets).toEqual({ calories: 1900, protein: 95, carbs: 240, fat: 55 });
    expect(input.slots).toEqual(['breakfast', 'lunch', 'snack', 'dinner']);
    expect(input.theme).toBe('cosy week');
    expect(input.constraints).toMatchObject({ dietType: 'vegetarian', maxCookMinutes: 30 });
    expect(toGenerateInput(f, profile).theme).toBeUndefined();
    expect(toGenerateInput({ ...f, dietType: 'Fasting' }, profile).fastDays).toEqual([1, 4]);
  });

  it('formFromPlan restores the saved settings; todayIndexOf compares calendar dates only', () => {
    const f = formFromPlan(plan(), profile);
    expect(f).toMatchObject({ budget: 2500, householdSize: 2, calories: 1900, dietFilter: 'vegetarian', allergens: ['peanuts'] });
    expect(todayIndexOf('2026-12-07T00:00:00.000Z', '2026-12-07')).toBe(0);
    expect(todayIndexOf('2026-12-07T00:00:00.000Z', '2026-12-13')).toBe(6);
    expect(todayIndexOf('2026-12-07T00:00:00.000Z', '2026-12-14')).toBe(-1);
    expect(todayIndexOf('2026-12-07T00:00:00.000Z', '2026-12-06')).toBe(-1);
  });
});

describe('RecipeDetailSlot', () => {
  it('asks guests to log in and links back to the recipe', () => {
    const out = html(h(RecipeDetailSlot, { recipe: { _id: 'abc123', title: 'Poha' } as never }));
    expect(out).toContain('Add to meal plan');
    expect(out).toContain('Log in');
    expect(out).toContain('/login?next=%2Frecipes%2Fabc123');
  });
});
