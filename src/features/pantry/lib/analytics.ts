/**
 * Waste analytics: totals, weekly buckets, waste score, waste-free streak, badges, tips. PURE (`now` injected).
 *
 * Waste score (value-weighted, Laplace-style shrinkage so one early mistake does not crater it):
 *   T          = consumed + donated + wasted   (Rs)
 *   wasteRate  = (wasted + k*p0) / (T + k)      k = Rs 150, prior p0 = 0.15
 *   rescueRate = rescued Rs / max(consumed Rs, 1)
 *   score      = round(100 * (0.70 (1 - wasteRate) + 0.20 rescueRate + 0.10 min(1, streak/14)))   weights sum to 1
 *   grade      A >= 85, B >= 70, C >= 55, D >= 40, else E;  T < Rs 100 -> "not enough data"
 *
 * Streak = waste-free days. Events are the days something was wasted PLUS the day an expired item that nobody resolved is
 * presumed wasted (expiry + 3 days grace), so not logging cannot inflate a streak. O(E log E).
 */
import { CATEGORY_LABELS, WASTE_REASONS, type CategoryKey } from '../data/constants';
import { dayIndex, dayIndexToDate, weekStartIndex } from './freshness';
import { buildTips, computeBadges, type TipSource } from './insights';
import type { Analytics, ImpactSnapshot, MoneyTotals, WeeklyBucket } from '../types';

export const GRACE_DAYS = 3;
const SHRINK_K = 150;
const PRIOR = 0.15;
const MIN_DATA_INR = 100;

export interface ResolvedLike {
  name: string;
  foodId?: string;
  category: string;
  status: 'consumed' | 'wasted' | 'donated';
  resolvedAt: Date;
  wasteReason?: string;
  impact: ImpactSnapshot;
}

export interface AnalyticsInput {
  /** every resolved item the caller loaded (the streak uses all of them; totals use the last `weeks`) */
  resolved: ResolvedLike[];
  /** expiresAt of active items that are already expired */
  expiredActive: Date[];
  /** earliest createdAt among the user's pantry items, null when there are none */
  firstActivityAt: Date | null;
  weeks: number;
  now?: Date;
}

const zero = (): MoneyTotals => ({ count: 0, grams: 0, valueInr: 0, co2Kg: 0 });
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

function gradeOf(score: number): string {
  return score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'E';
}

/** Current and best waste-free streak in days. */
export function computeStreaks(
  wastedDays: number[],
  expiredExpiryDays: number[],
  startIdx: number,
  todayIdx: number
): { current: number; best: number } {
  const events = [...new Set([...wastedDays, ...expiredExpiryDays.map((d) => d + GRACE_DAYS)])].filter((d) => d <= todayIdx).sort((a, b) => a - b);
  let prev = startIdx - 1;
  let best = 0;
  for (const e of events) {
    best = Math.max(best, e - prev - 1);
    prev = e;
  }
  const current = Math.max(0, todayIdx - prev);
  return { current, best: Math.max(best, current) };
}

export function wasteScore(consumed: number, donated: number, wasted: number, rescued: number, streakDays: number): { value: number | null; grade: string | null; reason?: 'not_enough_data' } {
  const total = consumed + donated + wasted;
  if (total < MIN_DATA_INR) return { value: null, grade: null, reason: 'not_enough_data' };
  const wasteRate = (wasted + SHRINK_K * PRIOR) / (total + SHRINK_K);
  const rescueRate = Math.min(1, rescued / Math.max(consumed, 1));
  const value = Math.round(100 * (0.7 * (1 - wasteRate) + 0.2 * rescueRate + 0.1 * Math.min(1, streakDays / 14)));
  const clamped = Math.max(0, Math.min(100, value));
  return { value: clamped, grade: gradeOf(clamped) };
}

export function buildAnalytics(input: AnalyticsInput): Analytics {
  const now = input.now ?? new Date();
  const todayIdx = dayIndex(now);
  const weeks = input.weeks;
  const firstWeek = weekStartIndex(now) - (weeks - 1) * 7;
  const from = dayIndexToDate(firstWeek);

  const totals = { consumed: zero(), wasted: zero(), donated: zero() };
  const weekly: WeeklyBucket[] = Array.from({ length: weeks }, (_, i) => ({
    weekStart: dayIndexToDate(firstWeek + i * 7).toISOString(),
    consumedValue: 0,
    donatedValue: 0,
    wastedValue: 0,
    co2Avoided: 0,
    co2Wasted: 0,
  }));
  const byCat = new Map<string, { wasted: number; consumed: number }>();
  const byReason = new Map<string, { count: number; value: number }>();
  let moneyRescued = 0;
  let co2Avoided = 0;
  let rescuedCount = 0;

  const windowed = input.resolved.filter((r) => r.resolvedAt.getTime() >= from.getTime());
  for (const r of windowed) {
    const t = totals[r.status];
    t.count += 1;
    t.grams += r.impact.grams;
    t.valueInr += r.impact.valueInr;
    t.co2Kg += r.impact.co2Kg;
    const bucket = weekly[Math.floor((weekStartIndex(r.resolvedAt) - firstWeek) / 7)];
    const cat = byCat.get(r.category) ?? { wasted: 0, consumed: 0 };
    if (r.status === 'consumed') {
      if (bucket) bucket.consumedValue += r.impact.valueInr;
      cat.consumed += r.impact.valueInr;
      if (r.impact.rescued) {
        moneyRescued += r.impact.valueInr;
        co2Avoided += r.impact.co2Kg;
        rescuedCount += 1;
        if (bucket) bucket.co2Avoided += r.impact.co2Kg;
      }
    } else if (r.status === 'donated') {
      if (bucket) {
        bucket.donatedValue += r.impact.valueInr;
        bucket.co2Avoided += r.impact.co2Kg;
      }
      co2Avoided += r.impact.co2Kg;
    } else {
      if (bucket) {
        bucket.wastedValue += r.impact.valueInr;
        bucket.co2Wasted += r.impact.co2Kg;
      }
      cat.wasted += r.impact.valueInr;
      const reason = r.wasteReason ?? 'other';
      const cur = byReason.get(reason) ?? { count: 0, value: 0 };
      cur.count += 1;
      cur.value += r.impact.valueInr;
      byReason.set(reason, cur);
    }
    byCat.set(r.category, cat);
  }

  const startIdx = input.firstActivityAt ? dayIndex(input.firstActivityAt) : todayIdx;
  const wastedDays = input.resolved.filter((r) => r.status === 'wasted').map((r) => dayIndex(r.resolvedAt));
  const streak = input.firstActivityAt
    ? computeStreaks(wastedDays, input.expiredActive.map((d) => dayIndex(d)), startIdx, todayIdx)
    : { current: 0, best: 0 };

  const consumedV = totals.consumed.valueInr;
  const donatedV = totals.donated.valueInr;
  const wastedV = totals.wasted.valueInr;
  const grand = consumedV + donatedV + wastedV;
  const tipSources: TipSource[] = windowed.map((r) => ({ name: r.name, foodId: r.foodId, status: r.status, wasteReason: r.wasteReason, impact: r.impact }));

  const round = (t: MoneyTotals): MoneyTotals => ({ count: t.count, grams: Math.round(t.grams), valueInr: Math.round(t.valueInr), co2Kg: r2(t.co2Kg) });
  const wasteCo2 = totals.wasted.co2Kg;

  return {
    weeks,
    from: from.toISOString(),
    to: now.toISOString(),
    totals: { consumed: round(totals.consumed), wasted: round(totals.wasted), donated: round(totals.donated) },
    moneyRescued: Math.round(moneyRescued),
    moneyWasted: Math.round(wastedV),
    co2Avoided: r2(co2Avoided),
    co2Wasted: r2(wasteCo2),
    rescuedCount,
    wasteRatePct: grand > 0 ? r1((wastedV / grand) * 100) : 0,
    byCategory: [...byCat.entries()]
      .map(([category, v]) => ({
        category,
        label: CATEGORY_LABELS[(category in CATEGORY_LABELS ? category : 'other') as CategoryKey],
        wastedValue: Math.round(v.wasted),
        consumedValue: Math.round(v.consumed),
      }))
      .filter((c) => c.wastedValue > 0 || c.consumedValue > 0)
      .sort((a, b) => b.wastedValue - a.wastedValue || b.consumedValue - a.consumedValue)
      .slice(0, 8),
    byReason: [...byReason.entries()]
      .map(([reason, v]) => ({ reason, label: WASTE_REASONS.find((w) => w.id === reason)?.label ?? 'Other', count: v.count, valueInr: Math.round(v.value) }))
      .sort((a, b) => b.valueInr - a.valueInr || b.count - a.count),
    weekly: weekly.map((w) => ({
      ...w,
      consumedValue: Math.round(w.consumedValue),
      donatedValue: Math.round(w.donatedValue),
      wastedValue: Math.round(w.wastedValue),
      co2Avoided: r2(w.co2Avoided),
      co2Wasted: r2(w.co2Wasted),
    })),
    score: wasteScore(consumedV, donatedV, wastedV, moneyRescued, streak.current),
    streak,
    badges: computeBadges({
      streak: streak.best,
      rescuedCount,
      co2Avoided,
      moneyRescued,
      donatedCount: totals.donated.count,
    }),
    tips: buildTips(tipSources, weeks),
    firstActivityAt: input.firstActivityAt ? input.firstActivityAt.toISOString() : null,
  };
}

