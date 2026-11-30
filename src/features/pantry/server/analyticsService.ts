/** Loads resolved / expired items and runs the pure analytics. Server only. */
import { Types } from 'mongoose';
import { PantryItem, type IPantryItem } from '@/models/PantryItem';
import { addDays } from '../lib/freshness';
import { buildAnalytics, type ResolvedLike } from '../lib/analytics';
import type { Analytics } from '../types';

const HISTORY_WEEKS = 26;

type Row = Pick<IPantryItem, 'name' | 'foodId' | 'category' | 'status' | 'resolvedAt' | 'consumedAt' | 'wastedAt' | 'updatedAt' | 'wasteReason' | 'impact'>;

export async function getAnalytics(userId: string, weeks: number, now: Date = new Date()): Promise<Analytics> {
  const user = new Types.ObjectId(userId);
  const since = addDays(now, -HISTORY_WEEKS * 7);
  const [rows, expired, first] = await Promise.all([
    PantryItem.find({ user, status: { $in: ['consumed', 'wasted', 'donated'] }, resolvedAt: { $gte: since } })
      .select('name foodId category status resolvedAt consumedAt wastedAt updatedAt wasteReason impact')
      .lean<Row[]>(),
    PantryItem.find({ user, status: 'active', expiresAt: { $lt: now } }).select('expiresAt').lean<{ expiresAt: Date }[]>(),
    PantryItem.findOne({ user }).sort({ createdAt: 1 }).select('createdAt').lean<{ createdAt: Date }>(),
  ]);
  const resolved: ResolvedLike[] = rows.map((r) => ({
    name: r.name,
    foodId: r.foodId,
    category: r.category,
    status: r.status as ResolvedLike['status'],
    resolvedAt: new Date(r.resolvedAt ?? r.consumedAt ?? r.wastedAt ?? r.updatedAt),
    wasteReason: r.wasteReason,
    impact: r.impact ?? { grams: 0, valueInr: 0, co2Kg: 0, daysLeftAtResolve: 0, rescued: false, estimated: true },
  }));
  return buildAnalytics({
    resolved,
    expiredActive: expired.map((e) => new Date(e.expiresAt)),
    firstActivityAt: first ? new Date(first.createdAt) : null,
    weeks,
    now,
  });
}
