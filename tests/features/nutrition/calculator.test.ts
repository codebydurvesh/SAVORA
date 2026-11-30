import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_MULTIPLIER,
  bmiCategory,
  bmrHarrisBenedict,
  bmrKatchMcArdle,
  bmrMifflin,
  calculateTargets,
  cmToFtIn,
  ftInToCm,
  kgToLb,
  lbToKg,
  projectWeight,
} from '@/features/nutrition/lib/calculator';
import type { CalcInputs } from '@/features/nutrition/types';

const male: CalcInputs = { sex: 'male', age: 30, heightCm: 180, weightKg: 80, activityLevel: 'moderate', goal: 'maintain' };
const female: CalcInputs = { sex: 'female', age: 25, heightCm: 165, weightKg: 60, activityLevel: 'moderate', goal: 'maintain' };

describe('BMR equations (hand-computed vectors)', () => {
  it('Mifflin-St Jeor', () => {
    expect(bmrMifflin('male', 30, 180, 80)).toBe(1780);
    expect(bmrMifflin('female', 25, 165, 60)).toBeCloseTo(1345.25, 2);
    expect(bmrMifflin('other', 30, 180, 80)).toBe(1780 - 5 - 78);
  });
  it('Harris-Benedict (revised)', () => {
    expect(bmrHarrisBenedict('male', 30, 180, 80)).toBeCloseTo(1853.632, 2);
    expect(bmrHarrisBenedict('female', 25, 165, 60)).toBeCloseTo(1405.333, 2);
  });
  it('Katch-McArdle', () => {
    expect(bmrKatchMcArdle(80, 20)).toBeCloseTo(370 + 21.6 * 64, 5);
  });
});

describe('calculateTargets', () => {
  it('TDEE = BMR x activity', () => {
    const r = calculateTargets(male);
    expect(r.bmr.mifflin).toBe(1780);
    expect(r.tdee).toBe(Math.round(1780 * 1.55)); // 2759
    expect(r.calorieTarget).toBe(2759);
    expect(r.activityTdee.sedentary).toBe(Math.round(1780 * ACTIVITY_MULTIPLIER.sedentary));
  });

  it('goal adjustments: -20 % lose, +10 % gain, +8 % muscle', () => {
    expect(calculateTargets({ ...male, goal: 'lose' }).calorieTarget).toBe(Math.round(2759 * 0.8));
    expect(calculateTargets({ ...male, goal: 'gain' }).calorieTarget).toBe(Math.round(2759 * 1.1));
    expect(calculateTargets({ ...male, goal: 'muscle' }).calorieTarget).toBe(Math.round(2759 * 1.08));
  });

  it('rate based delta: 0.5 kg/week = 550 kcal/day', () => {
    const r = calculateTargets({ ...male, goal: 'lose', rateKgPerWeek: 0.5 });
    expect(r.goal.deltaKcal).toBe(-550);
    expect(r.calorieTarget).toBe(2209);
    expect(r.goal.rateKgPerWeek).toBeCloseTo(-0.5, 1);
  });

  it('macros add up to the target for every goal and sex', () => {
    for (const goal of ['lose', 'maintain', 'gain', 'muscle'] as const) {
      for (const input of [male, female]) {
        const r = calculateTargets({ ...input, goal });
        const kcal = 4 * r.macros.proteinG + 4 * r.macros.carbsG + 9 * r.macros.fatG;
        expect(Math.abs(kcal - r.calorieTarget), `${input.sex} ${goal}`).toBeLessThanOrEqual(8);
        expect(r.macros.proteinG).toBeGreaterThanOrEqual(0.8 * input.weightKg - 1);
        expect(r.macros.fatG).toBeGreaterThanOrEqual(0.6 * input.weightKg - 1);
        expect(r.macros.proteinPct + r.macros.carbsPct + r.macros.fatPct).toBeGreaterThanOrEqual(98);
      }
    }
  });

  it('protein is capped at 35 % of calories; carbs never below 50 g (non-keto)', () => {
    const light = calculateTargets({ sex: 'female', age: 40, heightCm: 150, weightKg: 100, activityLevel: 'sedentary', goal: 'muscle' });
    expect(light.macros.proteinG * 4).toBeLessThanOrEqual(0.35 * light.calorieTarget + 4);
    expect(light.macros.carbsG).toBeGreaterThanOrEqual(50);
  });

  it('keto split is about 70 / 25 / 5', () => {
    const r = calculateTargets({ ...male, dietType: 'keto' });
    expect(r.macros.fatPct).toBeGreaterThanOrEqual(68);
    expect(r.macros.carbsPct).toBeLessThanOrEqual(7);
    expect(r.macros.carbsG).toBeLessThan(50);
  });

  it('applies calorie floors with a warning', () => {
    const r = calculateTargets({ sex: 'female', age: 60, heightCm: 150, weightKg: 45, activityLevel: 'sedentary', goal: 'lose', rateKgPerWeek: 1 });
    expect(r.calorieTarget).toBeGreaterThanOrEqual(1200);
    expect(r.warnings.join(' ')).toMatch(/minimum|capped/i);
  });

  it('caps the deficit at 25 % of TDEE', () => {
    const r = calculateTargets({ ...male, goal: 'lose', rateKgPerWeek: 1 });
    expect(r.calorieTarget).toBeGreaterThanOrEqual(Math.round(2759 * 0.75) - 1);
    expect(r.warnings.join(' ')).toMatch(/capped/i);
  });

  it('warns for under-18s', () => {
    expect(calculateTargets({ ...male, age: 16 }).warnings.join(' ')).toMatch(/under-18/);
  });

  it('BMI, categories and healthy range', () => {
    const r = calculateTargets(male);
    expect(r.bmi.value).toBeCloseTo(24.7, 1);
    expect(bmiCategory(24.7, 'who').category).toBe('normal');
    expect(bmiCategory(24.7, 'asian').category).toBe('overweight');
    expect(bmiCategory(17, 'who').category).toBe('underweight');
    expect(bmiCategory(31, 'who').label).toMatch(/class I/);
    expect(r.healthyRangeKg[0]).toBeCloseTo(18.5 * 1.8 * 1.8, 1);
    expect(calculateTargets({ ...male, population: 'who' }).healthyRangeKg[1]).toBeCloseTo(24.9 * 1.8 * 1.8, 1);
  });

  it('water: 35 ml/kg + activity, rounded to 50, clamped', () => {
    expect(calculateTargets(male).waterMl).toBe(3300); // 2800 + 500
    expect(calculateTargets(male).waterGlasses).toBe(13);
    expect(calculateTargets({ ...female, weightKg: 30, activityLevel: 'sedentary' }).waterMl).toBe(1500);
  });

  it('BMR method selection and graceful Katch fallback', () => {
    expect(calculateTargets({ ...male, bmrMethod: 'harris' }).bmr.used).toBeCloseTo(1853.6, 1);
    const r = calculateTargets({ ...male, bmrMethod: 'katch' });
    expect(r.bmr.method).toBe('mifflin');
    expect(r.warnings.join(' ')).toMatch(/body-fat/);
    expect(calculateTargets({ ...male, bmrMethod: 'katch', bodyFatPct: 20 }).bmr.method).toBe('katch');
  });
});

describe('projectWeight', () => {
  const lose: CalcInputs = { ...male, goal: 'lose' };
  it('is monotone, slows down and stops at the goal weight', () => {
    const pts = projectWeight(lose, undefined, 24);
    expect(pts[0].weightKg).toBe(80);
    for (let i = 1; i < pts.length; i++) expect(pts[i].weightKg).toBeLessThanOrEqual(pts[i - 1].weightKg);
    const firstDrop = pts[0].weightKg - pts[1].weightKg;
    const lastDrop = pts[pts.length - 2].weightKg - pts[pts.length - 1].weightKg;
    expect(lastDrop).toBeLessThanOrEqual(firstDrop + 0.05);
    const capped = projectWeight({ ...lose, targetWeightKg: 78 }, undefined, 52);
    expect(capped[capped.length - 1].weightKg).toBe(78);
    expect(capped.length).toBeLessThan(53);
  });
  it('maintenance stays flat', () => {
    const pts = projectWeight(male, undefined, 8);
    expect(Math.abs(pts[8].weightKg - 80)).toBeLessThan(0.3);
  });
});

describe('unit helpers', () => {
  it('convert lb / kg and ft+in / cm', () => {
    expect(lbToKg(220)).toBeCloseTo(99.79, 1);
    expect(kgToLb(100)).toBeCloseTo(220.46, 1);
    expect(ftInToCm(5, 10)).toBeCloseTo(177.8, 1);
    expect(cmToFtIn(177.8)).toEqual({ ft: 5, inch: 10 });
  });
});
