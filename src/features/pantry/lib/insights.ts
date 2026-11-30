/** Badges and rule-based storage / waste tips. PURE. */
import { getFoodById } from '@/lib/food';
import { BADGES, WASTE_REASONS } from '../data/constants';
import { formatQty } from './quantity';
import type { BadgeState, WasteTip } from '../types';

export interface BadgeMetrics {
  /** best waste-free streak ever seen in the data (days) */
  streak: number;
  rescuedCount: number;
  co2Avoided: number;
  moneyRescued: number;
  donatedCount: number;
}

/** Earned = metric >= threshold; `progress` is 0..1 for the locked ones. */
export function computeBadges(m: BadgeMetrics): BadgeState[] {
  return BADGES.map((b) => {
    const value = m[b.metric];
    return {
      id: b.id,
      label: b.label,
      description: b.description,
      earned: value >= b.threshold,
      progress: Math.min(1, Math.max(0, value / b.threshold)),
      threshold: b.threshold,
    };
  });
}

export interface TipSource {
  name: string;
  foodId?: string;
  status: 'consumed' | 'wasted' | 'donated';
  wasteReason?: string;
  impact: { valueInr: number; grams: number };
}

const reasonLabel = (id?: string) => WASTE_REASONS.find((r) => r.id === id)?.label.toLowerCase();

/**
 * Tips for the top-3 wasted foods (by rupees): the catalogue storage tip, "freeze it in portions" when the freezer keeps it
 * and the reason was timing-related, and "buy a bit less" with the weekly usage when the reason was over-buying.
 */
export function buildTips(items: TipSource[], weeks: number): WasteTip[] {
  const wasted = new Map<string, { name: string; foodId?: string; value: number; times: number; reasons: Map<string, number> }>();
  const usedGrams = new Map<string, number>();
  for (const it of items) {
    const key = it.foodId ?? it.name.toLowerCase();
    if (it.status === 'consumed') usedGrams.set(key, (usedGrams.get(key) ?? 0) + it.impact.grams);
    if (it.status !== 'wasted') continue;
    const cur = wasted.get(key) ?? { name: it.name, foodId: it.foodId, value: 0, times: 0, reasons: new Map() };
    cur.value += it.impact.valueInr;
    cur.times += 1;
    if (it.wasteReason) cur.reasons.set(it.wasteReason, (cur.reasons.get(it.wasteReason) ?? 0) + 1);
    wasted.set(key, cur);
  }
  return [...wasted.entries()]
    .sort((a, b) => b[1].value - a[1].value || b[1].times - a[1].times)
    .slice(0, 3)
    .map(([key, w]) => {
      const top = [...w.reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      const food = w.foodId ? getFoodById(w.foodId) : null;
      const sentences = [`You binned ${w.name.toLowerCase()} ${w.times === 1 ? 'once' : `${w.times} times`}${top ? ` (${reasonLabel(top)})` : ''}.`];
      const freezer = food?.shelfLifeDays.freezer;
      if ((top === 'expired' || top === 'forgot' || top === 'spoiled') && freezer) {
        sentences.push(`Freeze it in portions: it keeps ${freezer >= 60 ? `${Math.round(freezer / 30)} months` : `${freezer} days`} in the freezer.`);
      } else if (top === 'overbought') {
        const perWeek = (usedGrams.get(key) ?? 0) / Math.max(1, weeks);
        sentences.push(perWeek > 0 ? `You use about ${formatQty(Math.round(perWeek), 'g')} a week, so buy a little less.` : 'Buy a little less next time.');
      } else if (food?.storageTip) {
        sentences.push(food.storageTip);
      }
      return { foodId: w.foodId, name: w.name, wastedValue: Math.round(w.value), times: w.times, topReason: top, text: sentences.join(' ') };
    });
}
