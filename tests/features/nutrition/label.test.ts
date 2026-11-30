import { describe, expect, it } from 'vitest';
import { ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import { buildLabel, dvBand, formatLabelAmount, roundCalories } from '@/features/nutrition/lib/label';

describe('FDA rounding (21 CFR 101.9(c))', () => {
  it('calories', () => {
    expect(roundCalories(4)).toBe(0);
    expect(roundCalories(48)).toBe(50);
    expect(roundCalories(52)).toBe(50);
    expect(roundCalories(137)).toBe(140);
  });

  it('fat and saturated fat', () => {
    expect(formatLabelAmount('fat', 0.4).amount).toBe(0);
    expect(formatLabelAmount('fat', 2.3).amount).toBe(2.5);
    expect(formatLabelAmount('fat', 6.4).amount).toBe(6);
    expect(formatLabelAmount('saturatedFat', 4.9).text).toBe('5 g');
  });

  it('sodium', () => {
    expect(formatLabelAmount('sodium', 4).amount).toBe(0);
    expect(formatLabelAmount('sodium', 137).amount).toBe(135);
    expect(formatLabelAmount('sodium', 143).amount).toBe(140);
  });

  it('cholesterol', () => {
    expect(formatLabelAmount('cholesterol', 1).amount).toBe(0);
    expect(formatLabelAmount('cholesterol', 3).text).toBe('less than 5 mg');
    expect(formatLabelAmount('cholesterol', 7).amount).toBe(5);
    expect(formatLabelAmount('cholesterol', 8).amount).toBe(10);
  });

  it('carbs, fibre, sugars, protein', () => {
    expect(formatLabelAmount('carbs', 0.3).amount).toBe(0);
    expect(formatLabelAmount('fiber', 0.7).text).toBe('less than 1 g');
    expect(formatLabelAmount('sugar', 0.6).text).toBe('less than 1 g');
    expect(formatLabelAmount('protein', 0.7).text).toBe('1 g');
    expect(formatLabelAmount('protein', 13.6).amount).toBe(14);
  });
});

describe('buildLabel', () => {
  const per = { ...ZERO_NUTRIENTS, calories: 410, fat: 11.2, saturatedFat: 3, cholesterol: 0, sodium: 520, carbs: 61, fiber: 6, sugar: 4, protein: 14 };
  const label = buildLabel(per, 318, 4);

  it('computes % Daily Value from the UNROUNDED amount, nearest 1 %', () => {
    const row = (k: string) => label.rows.find((r) => r.key === k)!;
    expect(row('fat').dv).toBe(Math.round((11.2 / 78) * 100)); // 14
    expect(row('saturatedFat').dv).toBe(15);
    expect(row('sodium').dv).toBe(Math.round((520 / 2300) * 100)); // 23
    expect(row('carbs').dv).toBe(22);
    expect(row('fiber').dv).toBe(21);
  });

  it('has no % Daily Value for total sugars and protein (FDA gives none)', () => {
    expect(label.rows.find((r) => r.key === 'sugar')!.dv).toBeNull();
    expect(label.rows.find((r) => r.key === 'protein')!.dv).toBeNull();
  });

  it('rounds calories, formats the serving and states what is NOT tracked', () => {
    expect(label.calories).toBe(410);
    expect(label.servingText).toBe('1 serving (about 318 g)');
    expect(label.footnote).toMatch(/not tracked/i);
    expect(label.footnote).toMatch(/vitamin D/);
    expect(buildLabel(per, 0, 4).servingText).toBe('1 serving');
  });

  it('DV bands: <= 5 low, >= 20 high', () => {
    expect(dvBand(5)).toBe('low');
    expect(dvBand(6)).toBe('mid');
    expect(dvBand(20)).toBe('high');
    expect(dvBand(null)).toBeNull();
  });
});
