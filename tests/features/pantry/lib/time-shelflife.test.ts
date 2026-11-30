import { describe, expect, it } from 'vitest';
import { findFood } from '@/lib/food';
import {
  addDays,
  dayIndex,
  daysLeftOf,
  describeExpiry,
  endOfDayIST,
  freshnessScore,
  istDateString,
  tierOf,
  urgencyOf,
  weekStartIndex,
} from '@/features/pantry/lib/freshness';
import { baseDays, predictExpiry, relocate } from '@/features/pantry/lib/shelfLife';

// 2026-03-10 12:00 IST (a Tuesday)
const NOW = new Date('2026-03-10T06:30:00Z');
const food = (n: string) => {
  const f = findFood(n);
  if (!f) throw new Error(`missing food ${n}`);
  return f;
};
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);

describe('IST time model', () => {
  it('flips the calendar day at 18:30Z (IST midnight)', () => {
    const a = dayIndex(new Date('2026-03-10T18:29:59Z'));
    const b = dayIndex(new Date('2026-03-10T18:30:00Z'));
    expect(b).toBe(a + 1);
  });

  it('endOfDayIST is 18:29:59.999Z and stays inside the same IST day', () => {
    const end = endOfDayIST(NOW);
    expect(end.toISOString()).toBe('2026-03-10T18:29:59.999Z');
    expect(dayIndex(end)).toBe(dayIndex(NOW));
    expect(istDateString(end)).toBe('2026-03-10');
  });

  it('daysLeftOf counts IST calendar days (23:59 vs 00:01 edge)', () => {
    const late = new Date('2026-03-10T18:00:00Z'); // 23:30 IST on the 10th
    const early = new Date('2026-03-10T18:40:00Z'); // 00:10 IST on the 11th
    const exp = endOfDayIST(NOW);
    expect(daysLeftOf(exp, late)).toBe(0);
    expect(daysLeftOf(exp, early)).toBe(-1);
  });

  it('weekStartIndex returns the Monday of the IST week', () => {
    const monday = weekStartIndex(NOW);
    expect(istDateString(new Date(monday * 86_400_000))).toBe('2026-03-09');
    expect(weekStartIndex(addDays(NOW, 5))).toBe(monday); // Sunday the 15th
    expect(weekStartIndex(addDays(NOW, 6))).toBe(monday + 7); // Monday the 16th
  });
});

describe('freshness, tiers and urgency', () => {
  it('tier boundaries', () => {
    expect([-1, 0, 1, 2, 3, 4, 7, 8].map(tierOf)).toEqual(['expired', 'critical', 'critical', 'soon', 'soon', 'watch', 'watch', 'fresh']);
  });

  it('freshness is within 0..100, 100 when brand new, 0 when expired and never increases with time', () => {
    expect(freshnessScore(7, 7, 'dairy')).toBe(100);
    expect(freshnessScore(0, 7, 'dairy')).toBe(0);
    expect(freshnessScore(-3, 7, 'dairy')).toBe(0);
    let prev = 101;
    for (let r = 7; r >= 0; r -= 0.5) {
      const s = freshnessScore(r, 7, 'vegetable');
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
      expect(s).toBeLessThanOrEqual(prev);
      prev = s;
    }
  });

  it('decay is concave: still fairly fresh at half-life, then drops fast', () => {
    expect(freshnessScore(0.5, 1, 'dairy')).toBeGreaterThan(55);
    expect(freshnessScore(0.1, 1, 'dairy')).toBeLessThan(25);
    // a higher lambda keeps perishables "fresh" longer mid-life (more concave than dry goods)
    expect(freshnessScore(0.5, 1, 'meat')).toBeGreaterThan(freshnessScore(0.5, 1, 'grain'));
    // and loses more points over the last half of their life
    expect(freshnessScore(0.5, 1, 'meat')).toBeGreaterThan(freshnessScore(0.5, 1, 'dairy'));
  });

  it('urgency: today 1.0 (with money at risk), decays hyperbolically, zero when expired or beyond 7 days', () => {
    expect(urgencyOf(0, 200)).toBe(1);
    expect(urgencyOf(1, 200)).toBeCloseTo(0.667, 2);
    expect(urgencyOf(3, 200)).toBeCloseTo(0.4, 2);
    expect(urgencyOf(7, 200)).toBeCloseTo(0.222, 2);
    expect(urgencyOf(0, 0)).toBeCloseTo(0.7, 2); // Rs 0 at risk scales down to 0.7
    expect(urgencyOf(-1, 100)).toBe(0);
    expect(urgencyOf(8, 100)).toBe(0);
  });

  it('describeExpiry', () => {
    expect([0, 1, 3, -1, -4].map(describeExpiry)).toEqual(['Today', 'Tomorrow', 'In 3 days', 'Expired yesterday', 'Expired 4 days ago']);
  });
});

describe('expiry prediction', () => {
  it('is location aware: milk lasts days in the fridge, months in the freezer, and has no pantry figure', () => {
    const milk = food('milk');
    const fridge = predictExpiry({ food: milk, location: 'fridge', purchasedAt: NOW }, NOW);
    const freezer = predictExpiry({ food: milk, location: 'freezer', purchasedAt: NOW }, NOW);
    expect(fridge.basis).toBe('food');
    expect(fridge.confidence).toBe('high');
    expect(fridge.baseDays).toBe(5);
    expect(daysBetween(NOW, fridge.expiresAt)).toBe(5);
    expect(freezer.baseDays).toBe(90);
    expect(freezer.expiresAt.getTime()).toBeGreaterThan(fridge.expiresAt.getTime());
    const pantry = predictExpiry({ food: milk, category: 'dairy', location: 'pantry', purchasedAt: NOW }, NOW);
    expect(pantry.basis).not.toBe('food'); // catalogue does not recommend it -> fallback, lower confidence
    expect(pantry.confidence).not.toBe('high');
  });

  it('opening only ever SHORTENS the life', () => {
    for (const name of ['yogurt', 'milk', 'spinach', 'rice', 'butter', 'tomato', 'ketchup', 'paneer', 'bread']) {
      const f = findFood(name);
      if (!f) continue;
      for (const loc of ['pantry', 'fridge', 'freezer'] as const) {
        const closed = predictExpiry({ food: f, category: f.category, location: loc, purchasedAt: NOW }, NOW);
        const open = predictExpiry({ food: f, category: f.category, location: loc, purchasedAt: NOW, opened: true, openedAt: NOW }, NOW);
        expect(open.expiresAt.getTime()).toBeLessThanOrEqual(closed.expiresAt.getTime());
      }
    }
    const yog = food('yogurt');
    const closed = predictExpiry({ food: yog, location: 'fridge', purchasedAt: NOW }, NOW);
    const open = predictExpiry({ food: yog, location: 'fridge', purchasedAt: NOW, opened: true, openedAt: NOW }, NOW);
    expect(open.openedApplied).toBe(true);
    expect(open.expiresAt.getTime()).toBeLessThan(closed.expiresAt.getTime());
  });

  it('falls back food -> category -> default with falling confidence', () => {
    expect(baseDays(food('milk'), 'dairy', 'fridge').confidence).toBe('high');
    const cat = baseDays(null, 'vegetable', 'fridge');
    expect(cat).toMatchObject({ basis: 'category', confidence: 'medium', days: 7 });
    const dflt = baseDays(null, 'other', 'pantry');
    expect(dflt).toMatchObject({ basis: 'default', confidence: 'low', days: 30 });
  });

  it('cooked leftovers last 3 days in the fridge', () => {
    const p = predictExpiry({ food: null, location: 'fridge', purchasedAt: NOW, cooked: true }, NOW);
    expect(p.basis).toBe('cooked');
    expect(daysBetween(NOW, p.expiresAt)).toBe(3);
  });

  it('always ends the IST day', () => {
    const p = predictExpiry({ food: food('tomato'), location: 'fridge', purchasedAt: NOW }, NOW);
    expect(p.expiresAt.toISOString().endsWith('T18:29:59.999Z')).toBe(true);
  });
});

describe('relocation (life-fraction conservation)', () => {
  it('fridge -> freezer keeps the remaining FRACTION against the freezer base life', () => {
    const yog = food('yogurt'); // fridge 7 days, freezer 60
    const purchasedAt = addDays(NOW, -3);
    const expiresAt = endOfDayIST(addDays(purchasedAt, 7));
    const r = relocate({ food: yog, from: 'fridge', to: 'freezer', purchasedAt, expiresAt, shelfLifeDays: 7 }, NOW);
    const expectedDays = (1 - 3 / 7) * 60; // ~34.3
    expect(daysBetween(NOW, r.expiresAt)).toBeGreaterThanOrEqual(Math.floor(expectedDays));
    expect(daysBetween(NOW, r.expiresAt)).toBeLessThanOrEqual(Math.ceil(expectedDays) + 1);
  });

  it('freezer -> fridge applies the thaw penalty (half of the fraction-scaled fridge life)', () => {
    const yog = food('yogurt');
    const purchasedAt = addDays(NOW, -6);
    const expiresAt = endOfDayIST(addDays(purchasedAt, 60));
    const r = relocate({ food: yog, from: 'freezer', to: 'fridge', purchasedAt, expiresAt, shelfLifeDays: 60 }, NOW);
    const expectedDays = (1 - 6 / 60) * 7 * 0.5; // ~3.2
    expect(daysBetween(NOW, r.expiresAt)).toBeLessThanOrEqual(Math.ceil(expectedDays) + 1);
    expect(daysBetween(NOW, r.expiresAt)).toBeGreaterThanOrEqual(2);
  });
});
