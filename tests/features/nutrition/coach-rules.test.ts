import { describe, expect, it } from 'vitest';
import { ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import { bucketCoachInput, coachRules, MIN_COACH_DAYS, type CoachInput } from '@/features/nutrition/lib/coach-rules';
import type { DayTotal } from '@/features/nutrition/types';

const day = (i: number, over: Partial<typeof ZERO_NUTRIENTS> = {}, logged = true, dinner = 500): DayTotal => ({
  date: `2026-03-${String(i + 1).padStart(2, '0')}`,
  logged,
  entryCount: logged ? 3 : 0,
  nutrients: logged ? { ...ZERO_NUTRIENTS, calories: 2000, protein: 100, carbs: 250, fat: 67, fiber: 30, sugar: 30, sodium: 1800, saturatedFat: 15, ...over } : { ...ZERO_NUTRIENTS },
  byMeal: { breakfast: 400, lunch: 600, dinner: logged ? dinner : 0, snack: 100 },
});

const input = (days: DayTotal[]): CoachInput => ({ days, calorieTarget: 2000, macroTargets: { proteinG: 100, carbsG: 250, fatG: 67 }, weightKg: 70, goal: 'maintain' });
const week = (over: Partial<typeof ZERO_NUTRIENTS> = {}, dinner = 500) => Array.from({ length: 7 }, (_, i) => day(i, over, true, dinner));

describe('coachRules', () => {
  it('asks for more data below the minimum number of logged days', () => {
    const r = coachRules(input([day(0), day(1), day(2, {}, false), day(3, {}, false)]));
    expect(MIN_COACH_DAYS).toBe(3);
    expect(r).toHaveLength(1);
    expect(r[0].id).toBe('log_more');
  });

  it('praises a clean week and keeps at most 3 insights', () => {
    const r = coachRules(input(week()));
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r.every((i) => i.severity === 'good')).toBe(true);
    expect(r.map((i) => i.id)).toEqual(expect.arrayContaining(['streak']));
  });

  it('flags each problem and sorts warnings first', () => {
    const r = coachRules(input(week({ protein: 40, fiber: 5, sodium: 3500, saturatedFat: 30 })));
    expect(r.length).toBe(3);
    expect(r[0].severity).toBe('warn');
    const ids = coachRules(input(week({ sodium: 3500 }))).map((i) => i.id);
    expect(ids).toContain('sodium');
    expect(coachRules(input(week({ protein: 40 }))).map((i) => i.id)).toContain('protein');
    expect(coachRules(input(week({ fiber: 5 }))).map((i) => i.id)).toContain('fibre');
  });

  it('detects under-eating on >= 3 days and a heavy dinner', () => {
    const under = coachRules(input(week({ calories: 1200 })));
    expect(under.map((i) => i.id)).toContain('under');
    const heavy = coachRules(input(week({}, 1800)));
    expect(heavy.map((i) => i.id)).toContain('dinner');
  });
});

describe('bucketCoachInput (what the AI prompt may contain)', () => {
  const b = bucketCoachInput(input(week()), '2026-03-10');

  it('contains only bucketed numbers, the goal enum and the date', () => {
    expect(b.date).toBe('2026-03-10');
    expect(b.average.calories % 100).toBe(0);
    expect(b.average.proteinG % 10).toBe(0);
    expect(b.average.sodiumMg % 100).toBe(0);
    expect(b.goal).toBe('maintain');
    const strings: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === 'string') strings.push(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(b);
    expect(strings.sort()).toEqual(['2026-03-10', 'maintain']); // no free text: only the date and the goal enum
  });

  it('is identical for tiny changes within a bucket (so the AI cache hits all day)', () => {
    const base = bucketCoachInput(input(week({}, 600)), '2026-03-10');
    const a = bucketCoachInput(input(week({ calories: 2010, protein: 101 }, 600)), '2026-03-10');
    expect(a).toEqual(base);
  });
});
