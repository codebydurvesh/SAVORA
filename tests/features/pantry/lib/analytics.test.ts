import { describe, expect, it } from 'vitest';
import { addDays, dayIndex, istDateString } from '@/features/pantry/lib/freshness';
import { GRACE_DAYS, buildAnalytics, computeStreaks, wasteScore, type ResolvedLike } from '@/features/pantry/lib/analytics';
import { buildTips, computeBadges } from '@/features/pantry/lib/insights';
import type { ImpactSnapshot } from '@/features/pantry/types';

const NOW = new Date('2026-03-10T06:30:00Z'); // Tuesday
const imp = (valueInr: number, over: Partial<ImpactSnapshot> = {}): ImpactSnapshot => ({
  grams: 500,
  valueInr,
  co2Kg: 1,
  daysLeftAtResolve: 5,
  rescued: false,
  estimated: false,
  ...over,
});
const res = (
  status: ResolvedLike['status'],
  daysAgo: number,
  valueInr: number,
  extra: Omit<Partial<ResolvedLike>, 'impact'> & { impact?: Partial<ImpactSnapshot> } = {}
): ResolvedLike => ({
  name: 'Spinach',
  foodId: 'spinach',
  category: 'vegetable',
  status,
  resolvedAt: addDays(NOW, -daysAgo),
  ...extra,
  impact: imp(valueInr, extra.impact),
});

describe('buildAnalytics', () => {
  it('totals, rescued money, CO2 and waste by category / reason', () => {
    const a = buildAnalytics({
      resolved: [
        res('consumed', 1, 100, { impact: { rescued: true, co2Kg: 2 } }),
        res('consumed', 2, 50),
        res('wasted', 3, 40, { wasteReason: 'forgot', category: 'dairy', name: 'Milk', foodId: 'milk', impact: { co2Kg: 3 } }),
        res('wasted', 4, 20, { wasteReason: 'expired' }),
        res('donated', 5, 30, { impact: { co2Kg: 1.5 } }),
      ],
      expiredActive: [],
      firstActivityAt: addDays(NOW, -30),
      weeks: 8,
      now: NOW,
    });
    expect(a.totals.consumed).toMatchObject({ count: 2, valueInr: 150 });
    expect(a.totals.wasted).toMatchObject({ count: 2, valueInr: 60 });
    expect(a.totals.donated.count).toBe(1);
    expect(a.moneyRescued).toBe(100);
    expect(a.rescuedCount).toBe(1);
    expect(a.co2Avoided).toBeCloseTo(3.5, 1); // rescued 2 + donated 1.5
    expect(a.co2Wasted).toBeCloseTo(4, 1);
    expect(a.wasteRatePct).toBeCloseTo(units(60, 240), 1);
    expect(a.byCategory[0]).toMatchObject({ category: 'dairy', wastedValue: 40 });
    expect(a.byReason.map((r) => r.reason).sort()).toEqual(['expired', 'forgot']);
  });

  it('buckets weekly on Monday-start IST weeks and keeps the requested number of weeks', () => {
    const a = buildAnalytics({
      resolved: [res('consumed', 0, 10), res('consumed', 8, 20), res('wasted', 15, 30), res('consumed', 200, 99)],
      expiredActive: [],
      firstActivityAt: null,
      weeks: 4,
      now: NOW,
    });
    expect(a.weekly).toHaveLength(4);
    expect(a.weekly[3].consumedValue).toBe(10);
    expect(a.weekly[2].consumedValue).toBe(20);
    expect(a.weekly[1].wastedValue).toBe(30);
    expect(istDateString(new Date(a.weekly[3].weekStart))).toBe('2026-03-09');
    expect(a.totals.consumed.valueInr).toBe(30); // the 200-day-old item is outside the window
  });

  it('empty input gives zeros, never NaN', () => {
    const a = buildAnalytics({ resolved: [], expiredActive: [], firstActivityAt: null, weeks: 8, now: NOW });
    expect(a.wasteRatePct).toBe(0);
    expect(a.score).toEqual({ value: null, grade: null, reason: 'not_enough_data' });
    expect(a.streak).toEqual({ current: 0, best: 0 });
    expect(JSON.stringify(a)).not.toMatch(/NaN|null.*Infinity/);
    expect(a.tips).toEqual([]);
    expect(a.badges.every((b) => !b.earned)).toBe(true);
  });
});

const units = (w: number, total: number) => (w / total) * 100;

describe('waste score', () => {
  it('is null below Rs 100 of activity, otherwise bounded with letter grades', () => {
    expect(wasteScore(30, 0, 20, 0, 0).value).toBeNull();
    const perfect = wasteScore(2000, 0, 0, 1000, 20);
    expect(perfect.value).toBeLessThanOrEqual(100);
    expect(perfect.grade).toBe('A');
    const terrible = wasteScore(0, 0, 1000, 0, 0);
    expect(terrible.value).toBeGreaterThanOrEqual(0);
    expect(terrible.value!).toBeLessThan(40);
    expect(terrible.grade).toBe('E');
  });

  it('shrinks toward a prior: one early waste does not crater a small history', () => {
    const early = wasteScore(100, 0, 30, 0, 0).value!;
    const naive = Math.round(100 * 0.7 * (1 - 30 / 130));
    expect(early).toBeGreaterThan(naive);
    expect(wasteScore(1000, 0, 100, 0, 0).value!).toBeGreaterThan(wasteScore(100, 0, 100, 0, 0).value!);
  });

  it('more waste always scores lower; more rescue scores higher', () => {
    expect(wasteScore(500, 0, 50, 0, 0).value!).toBeGreaterThan(wasteScore(500, 0, 200, 0, 0).value!);
    expect(wasteScore(500, 0, 50, 300, 0).value!).toBeGreaterThan(wasteScore(500, 0, 50, 0, 0).value!);
  });
});

describe('streaks', () => {
  const today = dayIndex(NOW);

  it('counts days since the last waste event; with no events it counts since the first activity', () => {
    expect(computeStreaks([today - 9], [], today - 60, today)).toMatchObject({ current: 9 });
    expect(computeStreaks([], [], today - 4, today).current).toBe(5);
  });

  it('best is the longest gap, including the stretch before the first event', () => {
    // gaps: start..-40 = 10 days, -40..-30 = 9, -30..-5 = 24; today after -5 = 5
    const r = computeStreaks([today - 40, today - 30, today - 5], [], today - 50, today);
    expect(r.best).toBe(24);
    expect(r.current).toBe(5);
    expect(computeStreaks([today - 1], [], today - 50, today).best).toBe(49);
  });

  it('an unresolved EXPIRED item is presumed wasted after the grace period, so ignoring food cannot inflate a streak', () => {
    const expiredLongAgo = today - 10; // + 3 days grace = presumed wasted 7 days ago
    expect(computeStreaks([], [expiredLongAgo], today - 60, today).current).toBe(10 - GRACE_DAYS);
    const justExpired = computeStreaks([], [today - 1], today - 60, today); // still inside the grace period
    expect(justExpired.current).toBe(today - (today - 60) + 1);
  });
});

describe('badges and tips', () => {
  it('earns badges at their thresholds and reports progress for the rest', () => {
    const b = computeBadges({ streak: 7, rescuedCount: 2, co2Avoided: 6, moneyRescued: 100, donatedCount: 1 });
    const get = (id: string) => b.find((x) => x.id === id)!;
    expect(get('spark').earned).toBe(true);
    expect(get('week-warrior').earned).toBe(true);
    expect(get('fortnight-keeper').earned).toBe(false);
    expect(get('fortnight-keeper').progress).toBeCloseTo(0.5, 2);
    expect(get('rescuer').earned).toBe(false);
    expect(get('eco-saver').earned).toBe(true);
    expect(get('donor').earned).toBe(true);
    expect(get('thrifty').earned).toBe(false);
  });

  it('tips cover the top wasted foods with the storage advice that fits the reason', () => {
    const items = [
      ...[1, 2, 3].map(() => ({ name: 'Spinach', foodId: 'spinach', status: 'wasted' as const, wasteReason: 'forgot', impact: { valueInr: 30, grams: 250 } })),
      { name: 'Tomato', foodId: 'tomato', status: 'wasted' as const, wasteReason: 'overbought', impact: { valueInr: 50, grams: 1000 } },
      { name: 'Tomato', foodId: 'tomato', status: 'consumed' as const, impact: { valueInr: 25, grams: 500 } },
    ];
    const tips = buildTips(items, 8);
    expect(tips[0]).toMatchObject({ name: 'Spinach', times: 3, wastedValue: 90, topReason: 'forgot' });
    expect(tips[0].text).toMatch(/freez/i);
    expect(tips[1].text).toMatch(/buy a little less|a week/i);
    expect(buildTips([], 8)).toEqual([]);
  });
});
