import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { plannerPoolRecipes } from '@/features/meal-planner/data/plannerPool';
import { coreSeedModule } from '@/lib/seed/modules/core';
import { recipesPackSeedModule } from '@/lib/seed/modules/recipes-pack';
import { mealPlannerSeedModule, DEMO_ACTIVE_PLAN, DEMO_ARCHIVED_PLAN } from '@/lib/seed/modules/meal-planner';
import { runSeedModules } from '@/lib/seed/runner';
import { MealPlan } from '@/models/MealPlan';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { setupTestDB } from '../../helpers';

setupTestDB();

const MODULES = [coreSeedModule, recipesPackSeedModule, mealPlannerSeedModule];

describe('recipes-pack seed module (order 10)', () => {
  it('has the right identity and seeds the planner pool idempotently, keeping ids on --force', async () => {
    expect(recipesPackSeedModule).toMatchObject({ name: 'recipes-pack', order: 10 });
    expect(mealPlannerSeedModule).toMatchObject({ name: 'meal-planner', order: 60 });

    const first = await runSeedModules([coreSeedModule, recipesPackSeedModule]);
    expect(first.every((r) => !r.error)).toBe(true);
    const pool = await Recipe.find({ tags: 'planner-pool' });
    expect(pool).toHaveLength(plannerPoolRecipes.length);
    for (const r of pool) {
      expect(r.source).toBe('seed');
      expect(r.cuisine).toBeTruthy();
      expect(r.nutrition?.coverage).toBeGreaterThanOrEqual(0.9);
      expect(r.estimatedCost?.perServing).toBeGreaterThan(0);
    }

    await runSeedModules([coreSeedModule, recipesPackSeedModule]);
    expect(await Recipe.countDocuments({ tags: 'planner-pool' })).toBe(plannerPoolRecipes.length);

    const before = (await Recipe.findOne({ title: 'Palak Paneer with Roti' }))!;
    await runSeedModules([coreSeedModule, recipesPackSeedModule], { force: true });
    const after = (await Recipe.findOne({ title: 'Palak Paneer with Roti' }))!;
    expect(String(after._id)).toBe(String(before._id));
    expect(await Recipe.countDocuments({ tags: 'planner-pool' })).toBe(plannerPoolRecipes.length);
  });
});

describe('meal-planner seed module (order 60)', () => {
  it('creates an active + an archived plan for the demo user from the demo profile, idempotently', async () => {
    const results = await runSeedModules(MODULES);
    expect(results.find((r) => r.name === 'meal-planner')?.error).toBeUndefined();

    const demo = (await User.findOne({ email: process.env.SEED_DEMO_EMAIL }))!;
    const plans = await MealPlan.find({ user: demo._id });
    expect(plans).toHaveLength(2);
    const active = plans.find((p) => p.status === 'active')!;
    const archived = plans.find((p) => p.status === 'archived')!;
    expect(active.name).toBe(DEMO_ACTIVE_PLAN);
    expect(archived.name).toBe(DEMO_ARCHIVED_PLAN);

    // demo profile is the single source of truth: household 2, budget 2500, vegetarian, peanut-free
    expect(active.settings?.householdSize).toBe(2);
    expect(active.budget.weekly).toBe(2500);
    expect(active.targets.calories).toBe(1900);
    expect(active.days).toHaveLength(7);
    expect(active.days.flatMap((d) => d.meals.filter((m) => m.locked && m.recipe))).toHaveLength(2);

    const ids = active.days.flatMap((d) => d.meals.map((m) => m.recipe).filter(Boolean));
    const recipes = await Recipe.find({ _id: { $in: ids } });
    for (const r of recipes) {
      expect(r.allergens).not.toContain('peanuts');
      expect(r.dietTags).toContain('vegetarian');
      expect(r.ingredients.some((i) => /mushroom|bitter gourd/i.test(i.name))).toBe(false);
    }
    expect((active.totals.netCost ?? active.totals.cost)).toBeLessThanOrEqual(2500);

    // idempotent: running again changes nothing; --force regenerates the same two plans
    await runSeedModules(MODULES);
    expect(await MealPlan.countDocuments({ user: demo._id })).toBe(2);
    await runSeedModules(MODULES, { force: true });
    const again = await MealPlan.find({ user: demo._id });
    expect(again).toHaveLength(2);
    expect(again.filter((p) => p.status === 'active')).toHaveLength(1);
  }, 120_000);

  it('skips quietly when there is no recipe pool', async () => {
    const res = await runSeedModules([mealPlannerSeedModule]);
    expect(res[0].summary).toMatch(/skipped/);
    expect(await MealPlan.countDocuments()).toBe(0);
  });
});
