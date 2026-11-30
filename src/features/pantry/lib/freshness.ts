/**
 * Time model, freshness decay and urgency. PURE: every function takes `now` (default `new Date()`), so tests are deterministic.
 *
 * Day boundaries: one constant, IST (+05:30). `expiresAt` is always the END of an IST calendar day, so
 * "0 days left" means "use it today".
 */
import { DAY_MS, DECAY_LAMBDA, IST_OFFSET_MIN, AT_RISK_DAYS, type CategoryKey, type Tier } from '../data/constants';

const OFFSET_MS = IST_OFFSET_MIN * 60_000;

/** Calendar day number in IST (days since 1970-01-01 IST). */
export function dayIndex(d: Date | number): number {
  const t = typeof d === 'number' ? d : d.getTime();
  return Math.floor((t + OFFSET_MS) / DAY_MS);
}

/** 23:59:59.999 IST of the IST calendar day containing `d` (= 18:29:59.999Z). */
export function endOfDayIST(d: Date | number): Date {
  return new Date((dayIndex(d) + 1) * DAY_MS - OFFSET_MS - 1);
}

/** `d` shifted by whole days (IST has no DST, so this is exact). */
export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

/** Integer calendar days from `now` to the expiry day (negative once expired). */
export function daysLeftOf(expiresAt: Date, now: Date = new Date()): number {
  return dayIndex(expiresAt) - dayIndex(now);
}

/** Fractional days remaining (can be negative). */
export function remainingDays(expiresAt: Date, now: Date = new Date()): number {
  return (expiresAt.getTime() - now.getTime()) / DAY_MS;
}

/**
 * Freshness 0..100. Spoilage is slow at first and fast at the end, so the score is concave in the remaining life
 * fraction r = remaining / total:  score = 100 * (1 - e^(-lambda r)) / (1 - e^(-lambda)). lambda depends on the category
 * (fast perishables decay faster). Expired -> 0. O(1).
 */
export function freshnessScore(remaining: number, totalDays: number, category: CategoryKey | 'cooked' = 'other'): number {
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  const total = totalDays > 0 ? totalDays : Math.max(remaining, 1);
  const r = Math.min(1, remaining / total);
  const lambda = DECAY_LAMBDA[category] ?? DECAY_LAMBDA.other;
  return Math.round((100 * (1 - Math.exp(-lambda * r))) / (1 - Math.exp(-lambda)));
}

/** Urgency tier by whole calendar days left. */
export function tierOf(daysLeft: number): Tier {
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 1) return 'critical';
  if (daysLeft <= 3) return 'soon';
  if (daysLeft <= AT_RISK_DAYS) return 'watch';
  return 'fresh';
}

/**
 * Urgency weight in [0,1]: 0 when not at risk (expired or more than 7 days away), else
 * 1/(1 + daysLeft/2) scaled by the money at risk (0.7 .. 1.0 for Rs 0 .. Rs 200+). Today 1.0, tomorrow .67, 3 days .4, 7 days .22.
 */
export function urgencyOf(daysLeft: number, valueInr = 0): number {
  if (daysLeft < 0 || daysLeft > AT_RISK_DAYS) return 0;
  const time = 1 / (1 + daysLeft / 2);
  const money = 0.7 + 0.3 * Math.min(1, Math.max(0, valueInr) / 200);
  return Math.round(time * money * 1000) / 1000;
}

/** "Today", "Tomorrow", "In 3 days", "Expired yesterday", "Expired 2 days ago". */
export function describeExpiry(daysLeft: number): string {
  if (daysLeft === 0) return 'Today';
  if (daysLeft === 1) return 'Tomorrow';
  if (daysLeft > 1) return daysLeft > 60 ? `In ${Math.round(daysLeft / 30)} months` : `In ${daysLeft} days`;
  if (daysLeft === -1) return 'Expired yesterday';
  return `Expired ${-daysLeft} days ago`;
}

/** "2026-03-14" (IST calendar day) for date inputs. */
export function istDateString(d: Date): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

/** Monday-start IST week bucket: returns the IST day index of that Monday. */
export function weekStartIndex(d: Date | number): number {
  const idx = dayIndex(d);
  const dow = (((idx + 3) % 7) + 7) % 7; // 1970-01-01 was a Thursday -> Monday = 0
  return idx - dow;
}

/** Instant for the start (00:00 IST) of an IST day index. */
export function dayIndexToDate(idx: number): Date {
  return new Date(idx * DAY_MS - OFFSET_MS);
}
