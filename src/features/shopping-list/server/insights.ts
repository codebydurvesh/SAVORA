import { Types } from 'mongoose';
import { ShoppingList } from '@/models/ShoppingList';
import { computeAccuracy } from '../lib/insights';
import type { InsightsDTO } from '../types';

/** Spend / estimate accuracy over finished trips + most frequently listed items. One aggregation, one find. */
export async function loadInsights(userId: string): Promise<InsightsDTO> {
  const user = new Types.ObjectId(userId);
  const [done, frequent] = await Promise.all([
    ShoppingList.find({ user, status: 'completed', actualTotal: { $gt: 0 } })
      .sort({ completedAt: -1 })
      .limit(30)
      .select('name completedAt updatedAt actualTotal totals.estimatedCost')
      .lean(),
    ShoppingList.aggregate<{ _id: string; name: string; count: number }>([
      { $match: { user } },
      { $sort: { updatedAt: -1 } },
      { $limit: 50 },
      { $unwind: '$items' },
      { $match: { 'items.addedBy': { $ne: 'ai' }, 'items.key': { $exists: true } } },
      { $group: { _id: '$items.key', name: { $first: '$items.name' }, count: { $sum: 1 } } },
      { $match: { count: { $gte: 2 } } },
      { $sort: { count: -1, name: 1 } },
      { $limit: 8 },
    ]),
  ]);
  return {
    accuracy: computeAccuracy(
      done.map((l) => ({ name: l.name, date: new Date(l.completedAt ?? l.updatedAt).toISOString(), estimated: l.totals?.estimatedCost ?? 0, actual: l.actualTotal ?? 0 }))
    ),
    frequent: frequent.map((f) => ({ name: f.name, count: f.count })),
  };
}
