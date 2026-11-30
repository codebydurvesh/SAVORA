import { describe, expect, it } from 'vitest';
import { ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import { computeNutriScore, ENERGY_KJ, FIBRE_G, fvlPoints, gradeFromScore, pointsFor, PROTEIN_G, SAT_FAT_G, SODIUM_MG, SUGARS_G } from '@/features/nutrition/lib/nutriscore';

const n = (o: Partial<typeof ZERO_NUTRIENTS>) => ({ ...ZERO_NUTRIENTS, ...o });

describe('Nutri-Score points tables (2017)', () => {
  it('counts the thresholds strictly exceeded', () => {
    expect(pointsFor(335, ENERGY_KJ)).toBe(0);
    expect(pointsFor(335.1, ENERGY_KJ)).toBe(1);
    expect(pointsFor(3350, ENERGY_KJ)).toBe(9);
    expect(pointsFor(3350.1, ENERGY_KJ)).toBe(10);
    expect(pointsFor(4.5, SUGARS_G)).toBe(0);
    expect(pointsFor(45.1, SUGARS_G)).toBe(10);
    expect(pointsFor(1, SAT_FAT_G)).toBe(0);
    expect(pointsFor(10.5, SAT_FAT_G)).toBe(10);
    expect(pointsFor(90, SODIUM_MG)).toBe(0);
    expect(pointsFor(901, SODIUM_MG)).toBe(10);
    expect(pointsFor(0.7, FIBRE_G)).toBe(0);
    expect(pointsFor(3.6, FIBRE_G)).toBe(5);
    expect(pointsFor(1.6, PROTEIN_G)).toBe(0);
    expect(pointsFor(8.1, PROTEIN_G)).toBe(5);
  });

  it('fruit / veg / legume / nut points', () => {
    expect(fvlPoints(40, 'food')).toBe(0);
    expect(fvlPoints(41, 'food')).toBe(1);
    expect(fvlPoints(61, 'food')).toBe(2);
    expect(fvlPoints(81, 'food')).toBe(5);
    expect(fvlPoints(81, 'beverage')).toBe(10);
    expect(fvlPoints(61, 'beverage')).toBe(4);
  });

  it('grade cut-offs for foods and beverages', () => {
    expect(gradeFromScore(-1)).toBe('A');
    expect(gradeFromScore(0)).toBe('B');
    expect(gradeFromScore(2)).toBe('B');
    expect(gradeFromScore(3)).toBe('C');
    expect(gradeFromScore(10)).toBe('C');
    expect(gradeFromScore(11)).toBe('D');
    expect(gradeFromScore(18)).toBe('D');
    expect(gradeFromScore(19)).toBe('E');
    expect(gradeFromScore(1, 'beverage')).toBe('B');
    expect(gradeFromScore(2, 'beverage')).toBe('C');
    expect(gradeFromScore(5, 'beverage')).toBe('C');
    expect(gradeFromScore(6, 'beverage')).toBe('D');
    expect(gradeFromScore(10, 'beverage')).toBe('E');
  });
});

describe('computeNutriScore reference vectors (hand computed)', () => {
  it('apple -> A (-6)', () => {
    // 220 kJ = 52.6 kcal; sugar 10.4 -> 2; fibre 2.4 -> 3; fruit 100 % -> 5
    const r = computeNutriScore(n({ calories: 52.6, sugar: 10.4, saturatedFat: 0.05, sodium: 1, fiber: 2.4, protein: 0.3 }), 100);
    expect(r.points.negative).toEqual({ energy: 0, sugars: 2, satFat: 0, sodium: 0 });
    expect(r.points.positive).toEqual({ fibre: 3, protein: 0, fvl: 5 });
    expect(r.score).toBe(-6);
    expect(r.grade).toBe('A');
  });

  it('chocolate bar -> E (22): protein is NOT counted when A >= 11 and fruit points < 5', () => {
    const r = computeNutriScore(n({ calories: 530, sugar: 50, saturatedFat: 18, sodium: 20, fiber: 3.4, protein: 7 }), 0);
    expect(r.points.negative).toEqual({ energy: 6, sugars: 10, satFat: 10, sodium: 0 });
    expect(r.points.proteinCounted).toBe(false);
    expect(r.points.positive.fibre).toBe(4);
    expect(r.score).toBe(22);
    expect(r.grade).toBe('E');
  });

  it('protein IS counted when the fruit/veg points reach the maximum', () => {
    const r = computeNutriScore(n({ calories: 600, sugar: 50, saturatedFat: 18, sodium: 20, fiber: 0, protein: 9 }), 90);
    expect(r.points.proteinCounted).toBe(true);
    expect(r.score).toBe(r.points.negative.energy + 10 + 10 + 0 - (0 + 5 + 5));
  });

  it('cola as a beverage -> E (14)', () => {
    // 42 kcal = 176 kJ -> ceil(176/30) = 6 ; sugar 10.6 -> ceil(10.6/1.5) = 8
    const r = computeNutriScore(n({ calories: 42, sugar: 10.6, sodium: 4 }), 0, 'beverage');
    expect(r.points.negative.energy).toBe(6);
    expect(r.points.negative.sugars).toBe(8);
    expect(r.score).toBe(14);
    expect(r.grade).toBe('E');
  });

  it('a zero-calorie drink never gets better than B (A is water only)', () => {
    const r = computeNutriScore(n({ calories: 0 }), 0, 'beverage');
    expect(r.score).toBe(0);
    expect(r.grade).toBe('B');
  });

  it('is robust to garbage input', () => {
    const r = computeNutriScore(n({ calories: NaN, sugar: -5 }), NaN);
    expect(r.score).toBe(0);
    expect(['A', 'B']).toContain(r.grade);
  });

  it('offers an improvement hint for non-A grades and none for A', () => {
    const e = computeNutriScore(n({ calories: 530, sugar: 50, saturatedFat: 18, sodium: 20, fiber: 3.4, protein: 7 }), 0);
    expect(e.hint).toMatch(/would lift this to D/);
    const a = computeNutriScore(n({ calories: 52.6, sugar: 10.4, fiber: 2.4 }), 100);
    expect(a.hint).toBeUndefined();
  });
});
