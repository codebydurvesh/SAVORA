import { describe, expect, it } from 'vitest';
import { ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import { addDays, dayRange, defaultMeal, diffDays, isValidDay, localToday } from '@/features/nutrition/lib/dates';
import { buildSeries, computeStats, dayStatus, fillDays, type RawDayRow } from '@/features/nutrition/lib/log-stats';

const row = (date: string, calories: number, meal: RawDayRow['meal'] = 'lunch', count = 1): RawDayRow => ({
  date,
  meal,
  count,
  nutrients: { ...ZERO_NUTRIENTS, calories, protein: calories / 20, carbs: calories / 10, fat: calories / 40 },
});

describe('date helpers (client-local YYYY-MM-DD strings)', () => {
  it('validates real calendar days', () => {
    expect(isValidDay('2026-02-28')).toBe(true);
    expect(isValidDay('2028-02-29')).toBe(true);
    expect(isValidDay('2026-02-29')).toBe(false);
    expect(isValidDay('2026-13-01')).toBe(false);
    expect(isValidDay('26-1-1')).toBe(false);
    expect(isValidDay(20260101)).toBe(false);
  });
  it('does arithmetic across month / year / leap boundaries without timezone drift', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2026-03-01', '2026-02-01')).toBe(28);
    expect(dayRange('2026-03-02', 4)).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });
  it('localToday uses the local calendar and defaultMeal buckets the hour', () => {
    expect(localToday(new Date(2026, 10, 5, 23, 59))).toBe('2026-11-05');
    expect([6, 12, 17, 21].map(defaultMeal)).toEqual(['breakfast', 'lunch', 'snack', 'dinner']);
  });
});

describe('fillDays / series / stats', () => {
  const end = '2026-03-10';
  const rows = [row('2026-03-10', 1000, 'lunch'), row('2026-03-10', 1000, 'dinner'), row('2026-03-09', 2000), row('2026-03-07', 3000), row('2026-02-01', 999)];
  const days = fillDays(rows, end, 7);

  it('zero-fills a continuous window and ignores rows outside it', () => {
    expect(days.map((d) => d.date)).toEqual(dayRange(end, 7));
    expect(days.find((d) => d.date === '2026-03-08')).toMatchObject({ logged: false, entryCount: 0 });
    expect(days[6].nutrients.calories).toBe(2000);
    expect(days[6].byMeal).toEqual({ breakfast: 0, lunch: 1000, dinner: 1000, snack: 0 });
    expect(days.reduce((s, d) => s + d.entryCount, 0)).toBe(4);
  });

  it('status buckets at 85 % and 110 % of the target', () => {
    const day = (cal: number, logged = true) => ({ logged, nutrients: { ...ZERO_NUTRIENTS, calories: cal } });
    expect(dayStatus(day(1699), 2000)).toBe('under');
    expect(dayStatus(day(1700), 2000)).toBe('on');
    expect(dayStatus(day(2200), 2000)).toBe('on');
    expect(dayStatus(day(2201), 2000)).toBe('over');
    expect(dayStatus(day(0, false), 2000)).toBe('none');
  });

  it('7-day moving average only averages LOGGED days', () => {
    const series = buildSeries(days, 2000);
    expect(series[0].sma7).toBeNull(); // 03-04 nothing logged yet
    expect(series.find((d) => d.date === '2026-03-07')!.sma7).toBe(3000);
    expect(series[6].sma7).toBe(Math.round((3000 + 2000 + 2000) / 3));
  });

  it('stats: averages, adherence, streak (empty last day does not break it), best / highest', () => {
    const series = buildSeries(days, 2000);
    const s = computeStats(series, 2000);
    expect(s.loggedDays).toBe(3);
    expect(s.avgCalories).toBe(Math.round(7000 / 3));
    expect(s.adherencePct).toBe(67); // 03-09 and 03-10 total 2000 (on target), 03-07 is 3000 (over)
    expect(s.streak).toBe(2); // 03-09 + 03-10 (03-08 empty)
    expect(s.highestDay).toEqual({ date: '2026-03-07', calories: 3000 });
    expect(s.bestDay).toEqual({ date: '2026-03-09', calories: 2000 });
    const todayEmpty = buildSeries(fillDays([row('2026-03-09', 2000), row('2026-03-08', 2000)], end, 7), 2000);
    expect(computeStats(todayEmpty, 2000).streak).toBe(2);
  });

  it('no logs -> zeros, no division by zero', () => {
    const s = computeStats(buildSeries(fillDays([], end, 7), 2000), 2000);
    expect(s).toMatchObject({ loggedDays: 0, avgCalories: 0, adherencePct: 0, streak: 0, bestDay: null, completeness: 0 });
    expect(s.macroSplit).toEqual({ protein: 0, carbs: 0, fat: 0 });
  });
});
