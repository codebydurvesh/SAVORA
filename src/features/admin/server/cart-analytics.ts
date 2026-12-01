import type { Types } from 'mongoose';
import { z } from 'zod';
import type { CartAnalytics, CartTrendPoint, CartValueRow, PopularCartItem } from '@/features/admin/types';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import '@/models/User'; // registers the model used by populate()

/**
 * `GET /api/admin/cart-analytics?days=7|30|90` - popular items, daily trends and cart values for the admin panel.
 * Everything is computed by MongoDB aggregation pipelines; the JS below only zero-fills the day buckets and shapes rows.
 */

export const CART_ANALYTICS_WINDOWS = [7, 30, 90] as const;
export const DEFAULT_CART_ANALYTICS_DAYS = 30;
const TOP_LIMIT = 10;
const DAY_MS = 86_400_000;

export const cartAnalyticsQuerySchema = z.object({
  days: z.coerce
    .number()
    .refine((d) => (CART_ANALYTICS_WINDOWS as readonly number[]).includes(d), 'days must be 7, 30 or 90')
    .default(DEFAULT_CART_ANALYTICS_DAYS),
});

const round2 = (n: number) => Math.round(n * 100) / 100;
const utcDayStart = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface PopularRow {
  _id: Types.ObjectId;
  added: number;
  purchased: number;
  removed: number;
  users: number;
  latest: { name: string; imageUrl: string; category: string };
}

interface DailyRow {
  _id: { day: string; action: 'add' | 'remove' | 'purchase' };
  qty: number;
}

/** Sums of `quantity` per action, as `$group` accumulators. */
const sumByAction = {
  added: { $sum: { $cond: [{ $eq: ['$action', 'add'] }, '$quantity', 0] } },
  purchased: { $sum: { $cond: [{ $eq: ['$action', 'purchase'] }, '$quantity', 0] } },
  removed: { $sum: { $cond: [{ $eq: ['$action', 'remove'] }, '$quantity', 0] } },
};

/**
 * @param days window length (the last `days` UTC days INCLUDING today)
 * @param now  injectable clock for tests
 */
export async function getCartAnalytics(days: number = DEFAULT_CART_ANALYTICS_DAYS, now: Date = new Date()): Promise<CartAnalytics> {
  const todayStart = utcDayStart(now);
  const since = new Date(todayStart - (days - 1) * DAY_MS);
  const until = new Date(todayStart + DAY_MS);
  const inWindow = { createdAt: { $gte: since, $lt: until } };

  const [popularRows, dailyRows, cartStats, topSnapshots] = await Promise.all([
    // Popular: per (ingredient, user) first so "distinct users who added it" needs no big $addToSet, then per ingredient.
    // `latest` is the newest event's name / image / category (documents compare field by field, `at` first).
    CartEvent.aggregate<PopularRow>([
      { $match: inWindow },
      {
        $group: {
          _id: { ingredient: '$ingredient', user: '$user' },
          ...sumByAction,
          latest: { $max: { at: '$createdAt', name: '$name', imageUrl: '$imageUrl', category: '$category' } },
        },
      },
      {
        $group: {
          _id: '$_id.ingredient',
          added: { $sum: '$added' },
          purchased: { $sum: '$purchased' },
          removed: { $sum: '$removed' },
          users: { $sum: { $cond: [{ $gt: ['$added', 0] }, 1, 0] } },
          latest: { $max: '$latest' },
        },
      },
      { $match: { added: { $gt: 0 } } },
      { $sort: { added: -1, users: -1, 'latest.name': 1, _id: 1 } },
      { $limit: TOP_LIMIT },
    ]),

    CartEvent.aggregate<DailyRow>([
      { $match: inWindow },
      {
        $group: {
          _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } }, action: '$action' },
          qty: { $sum: '$quantity' },
        },
      },
    ]),

    CartSnapshot.aggregate<{ activeCarts: number; totalValue: number; largestValue: number }>([
      { $match: { itemCount: { $gt: 0 } } },
      { $group: { _id: null, activeCarts: { $sum: 1 }, totalValue: { $sum: '$total' }, largestValue: { $max: '$total' } } },
    ]),

    // Only the user's NAME is populated - never the email.
    CartSnapshot.find({ itemCount: { $gt: 0 } })
      .sort({ total: -1, updatedAt: -1 })
      .limit(TOP_LIMIT)
      .select('user itemCount total updatedAt')
      .populate<{ user: { _id: Types.ObjectId; name?: string } | null }>({ path: 'user', select: 'name' })
      .lean(),
  ]);

  const popularItems: PopularCartItem[] = popularRows.map((r) => ({
    ingredientId: String(r._id),
    name: r.latest?.name ?? '',
    imageUrl: r.latest?.imageUrl ?? '',
    category: r.latest?.category ?? 'Other',
    added: r.added,
    purchased: r.purchased,
    removed: r.removed,
    users: r.users,
  }));

  // One bucket per day of the window, zero-filled.
  const buckets = new Map<string, CartTrendPoint>();
  for (let i = 0; i < days; i++) {
    const date = dayKey(todayStart - (days - 1 - i) * DAY_MS);
    buckets.set(date, { date, added: 0, purchased: 0, removed: 0 });
  }
  for (const row of dailyRows) {
    const bucket = buckets.get(row._id.day);
    if (!bucket) continue;
    if (row._id.action === 'add') bucket.added += row.qty;
    else if (row._id.action === 'purchase') bucket.purchased += row.qty;
    else if (row._id.action === 'remove') bucket.removed += row.qty;
  }
  const daily = [...buckets.values()];
  const totals = daily.reduce(
    (t, d) => ({ added: t.added + d.added, purchased: t.purchased + d.purchased, removed: t.removed + d.removed }),
    { added: 0, purchased: 0, removed: 0 }
  );

  const stats = cartStats[0];
  const activeCarts = stats?.activeCarts ?? 0;
  const totalValue = round2(stats?.totalValue ?? 0);
  const topCarts: CartValueRow[] = topSnapshots.map((s) => ({
    userId: String(s.user?._id ?? ''),
    userName: s.user?.name || 'Deleted user',
    itemCount: s.itemCount,
    value: round2(s.total),
    updatedAt: new Date(s.updatedAt).toISOString(),
  }));

  return {
    days,
    popularItems,
    trends: { totals, daily },
    cartValue: {
      activeCarts,
      totalValue,
      averageValue: activeCarts > 0 ? round2(totalValue / activeCarts) : 0,
      largestValue: round2(stats?.largestValue ?? 0),
      topCarts,
    },
  };
}
