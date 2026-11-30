import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAST_DAYS,
  PORTIONS,
  defaultTargets,
  hashSeed,
  istToday,
  layoutFor,
  mondayOf,
  mulberry32,
  SLOT_ORDER,
} from '@/features/meal-planner/lib/config';

describe('seeded PRNG', () => {
  it('is deterministic and in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 200 }, () => a());
    expect(xs).toEqual(Array.from({ length: 200 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new Set(xs).size).toBeGreaterThan(190);
  });

  it('different seeds diverge; hashSeed is stable', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
    expect(hashSeed('a', 1)).toBe(hashSeed('a', 1));
    expect(hashSeed('a', 1)).not.toBe(hashSeed('a', 2));
  });
});

describe('defaultTargets', () => {
  it('honours the profile calorie target and macroTargets (non-keto)', () => {
    const t = defaultTargets({ dailyCalorieTarget: 1900, macroTargets: { proteinG: 95, carbsG: 240, fatG: 55 } }, 'Balanced');
    expect(t).toEqual({ calories: 1900, protein: 95, carbs: 240, fat: 55 });
  });

  it('falls back to Mifflin-St Jeor, then to 2000 kcal', () => {
    const t = defaultTargets({ sex: 'female', age: 28, heightCm: 165, weightKg: 58, activityLevel: 'moderate', healthGoal: 'maintain' }, 'Balanced');
    expect(t.calories).toBeGreaterThan(1800);
    expect(t.calories).toBeLessThan(2300);
    expect(defaultTargets({}, 'Balanced').calories).toBe(2000);
    expect(defaultTargets(null, 'Balanced').calories).toBe(2000);
  });

  it('uses a keto split instead of profile macros', () => {
    const t = defaultTargets({ dailyCalorieTarget: 2000, macroTargets: { proteinG: 100, carbsG: 250, fatG: 60 } }, 'Keto');
    expect(t.carbs).toBeLessThan(60);
    expect(t.fat).toBeGreaterThan(130);
  });

  it('clamps absurd calories', () => {
    expect(defaultTargets({ dailyCalorieTarget: 100000 }, 'Balanced').calories).toBe(5000);
  });
});

describe('layoutFor', () => {
  it('shares each active day across its slots and they sum to 1', () => {
    for (const diet of ['Balanced', 'Keto', 'Vegan', 'Intermittent', 'Fasting'] as const) {
      const l = layoutFor(diet, ['breakfast', 'lunch', 'snack', 'dinner'], DEFAULT_FAST_DAYS, 2000);
      for (let d = 0; d < 7; d++) {
        const sum = SLOT_ORDER.reduce((s, slot) => s + l.dayShares[d][slot], 0);
        expect(sum).toBeCloseTo(1, 6);
      }
    }
  });

  it('Intermittent drops breakfast into a fasting-window placeholder', () => {
    const l = layoutFor('Intermittent', ['breakfast', 'lunch', 'dinner'], [], 2000);
    expect(l.daySlots[0]).toEqual(['lunch', 'dinner']);
    expect(l.placeholders[0][0].slot).toBe('breakfast');
  });

  it('Fasting (5:2) makes two light days with dinner only and a 500 kcal floor', () => {
    const l = layoutFor('Fasting', ['breakfast', 'lunch', 'dinner'], [1, 4], 1900);
    expect(l.fasting.filter(Boolean)).toHaveLength(2);
    expect(l.daySlots[1]).toEqual(['dinner']);
    expect(l.dayFactor[1] * 1900).toBeGreaterThanOrEqual(500);
    expect(l.dayFactor[1]).toBeLessThan(0.4);
    expect(l.dayFactor[0]).toBe(1);
  });

  it('locked meals keep a slot the mode would drop', () => {
    const l = layoutFor('Intermittent', ['breakfast', 'lunch', 'dinner'], [], 2000, [['breakfast'], [], [], [], [], [], []]);
    expect(l.daySlots[0]).toContain('breakfast');
  });
});

describe('dates', () => {
  it('mondayOf / istToday', () => {
    expect(mondayOf('2026-12-02')).toBe('2026-11-30');
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(mondayOf('2026-12-06')).toBe('2026-11-30');
    expect(istToday(new Date('2026-11-30T20:00:00Z'))).toBe('2026-12-01'); // already tomorrow in India
  });

  it('portion table is ordered', () => {
    expect([...PORTIONS]).toEqual([...PORTIONS].sort((a, b) => a - b));
  });
});
