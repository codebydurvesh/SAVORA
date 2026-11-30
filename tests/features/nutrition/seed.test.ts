import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async (rule: { limit: number }) => ({ allowed: true, remaining: rule.limit })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { coreSeedModule } from '@/lib/seed/modules/core';
import nutritionSeedModule from '@/lib/seed/modules/nutrition';
import { runSeedModules } from '@/lib/seed/runner';
import { DEMO_PROFILE } from '@/lib/seed/users';
import { NutritionLog } from '@/models/NutritionLog';
import { User } from '@/models/User';
import { setupTestDB } from '../../helpers';
import { dayOffset } from './helpers';

setupTestDB();

describe('nutrition seed module', () => {
  it('has the agreed slot', () => {
    expect(nutritionSeedModule.name).toBe('nutrition');
    expect(nutritionSeedModule.order).toBe(50);
  });

  it('seeds ~30 days of demo log scaled to the demo targets; idempotent; never touches real entries', async () => {
    const results = await runSeedModules([coreSeedModule, nutritionSeedModule]);
    expect(results.find((r) => r.name === 'nutrition')?.error).toBeUndefined();

    const demo = await User.findOne({ email: process.env.SEED_DEMO_EMAIL });
    expect(demo).toBeTruthy();
    const seeded = await NutritionLog.find({ user: demo!._id, seed: true }).lean();
    expect(seeded.length).toBeGreaterThan(60);
    expect(new Set(seeded.map((e) => e.date)).size).toBe(27); // 30 days - 3 skipped

    const byDay = new Map<string, number>();
    for (const e of seeded) byDay.set(e.date, (byDay.get(e.date) ?? 0) + e.nutrients.calories);
    // today is partial (breakfast + lunch only)
    const todayMeals = seeded.filter((e) => e.date === dayOffset(0)).map((e) => e.meal).sort();
    expect(todayMeals).toEqual(['breakfast', 'lunch']);
    // completed days are scaled around the demo profile target (1900 kcal), not overwritten
    const full = [...byDay.entries()].filter(([d]) => d !== dayOffset(0)).map(([, k]) => k);
    const avg = full.reduce((a, b) => a + b, 0) / full.length;
    expect(avg).toBeGreaterThan(0.7 * DEMO_PROFILE.dailyCalorieTarget!);
    expect(avg).toBeLessThan(1.3 * DEMO_PROFILE.dailyCalorieTarget!);
    expect((await User.findById(demo!._id).lean())?.profile.dailyCalorieTarget).toBe(DEMO_PROFILE.dailyCalorieTarget);

    // the demo user dislikes mushroom / bitter gourd: those recipes never appear in the log
    expect(seeded.some((e) => /mushroom|bitter gourd/i.test(e.name))).toBe(false);

    // every entry is a recipe snapshot with sane nutrients
    expect(seeded.every((e) => e.source === 'recipe' && e.recipe && e.nutrients.calories > 0 && e.basis.calories > 0)).toBe(true);

    // a real (non-seed) entry survives a re-seed and the seeded count is unchanged
    await NutritionLog.create({ user: demo!._id, date: dayOffset(0), meal: 'snack', source: 'custom', name: 'mine', portion: { amount: 1, unit: 'serving' }, basis: { calories: 50 }, nutrients: { calories: 50 } });
    const before = seeded.length;
    await runSeedModules([nutritionSeedModule]);
    expect(await NutritionLog.countDocuments({ user: demo!._id, seed: true })).toBe(before);
    expect(await NutritionLog.countDocuments({ user: demo!._id, name: 'mine' })).toBe(1);
  });

  it('skips cleanly when there are no recipes', async () => {
    const results = await runSeedModules([nutritionSeedModule]);
    expect(results[0].error).toBeUndefined();
    expect(results[0].summary).toMatch(/skipped/);
  });
});
