import { z } from 'zod';
import { apiHandler, ok, parseQuery } from '@/lib/api';
import { POPULAR_SWAPS } from '@/features/substitutions/data/popular';
import { getNode, nutriFoodOf, outgoing } from '@/features/substitutions/lib/graph';
import { ratioLabel } from '@/features/substitutions/lib/quantity';
import { buildWhy } from '@/features/substitutions/lib/ranking';
import type { PopularItem } from '@/features/substitutions/types';
import { SubstitutionFeedback } from '@/models/SubstitutionFeedback';

export const runtime = 'nodejs';

const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(24).default(12) });

/** GET /api/substitutions/popular - curated popular swaps (work without AI) merged with the community's top-voted edges. */
export const GET = apiHandler(
  async (req) => {
    const { limit } = parseQuery(req, querySchema);
    let votes = new Map<string, { up: number; down: number }>();
    try {
      const agg = await SubstitutionFeedback.aggregate<{ _id: { from: string; to: string }; up: number; down: number }>([
        {
          $group: {
            _id: { from: '$from', to: '$to' },
            up: { $sum: { $cond: [{ $gt: ['$vote', 0] }, 1, 0] } },
            down: { $sum: { $cond: [{ $lt: ['$vote', 0] }, 1, 0] } },
          },
        },
      ]);
      votes = new Map(agg.map((r) => [`${r._id.from}>${r._id.to}`, { up: r.up, down: r.down }]));
    } catch {
      /* votes are optional */
    }

    const build = (from: string, to: string, why?: string): PopularItem | null => {
      const a = getNode(from);
      const b = getNode(to);
      const edge = outgoing(from).find((e) => e.to === to);
      if (!a || !b || !edge) return null;
      const fa = nutriFoodOf(a);
      const fb = nutriFoodOf(b);
      const kcal =
        fa && fb && fa.per100g.calories > 0
          ? Math.round(((fb.per100g.calories * edge.ratio - fa.per100g.calories) / fa.per100g.calories) * 100)
          : null;
      const v = votes.get(`${from}>${to}`);
      return {
        from,
        to,
        fromName: a.name,
        toName: b.name,
        ratioLabel: ratioLabel(edge),
        why: why ?? buildWhy(a, b, edge),
        ...(v ? { votes: v.up - v.down } : {}),
        kcalDeltaPct: edge.per ? null : kcal,
      };
    };

    const items: PopularItem[] = [];
    const seen = new Set<string>();
    for (const p of POPULAR_SWAPS) {
      const item = build(p.from, p.to, p.why);
      if (item) {
        items.push(item);
        seen.add(`${p.from}>${p.to}`);
      }
    }
    // community favourites that are not curated yet
    const extras = [...votes.entries()]
      .filter(([key, v]) => !seen.has(key) && v.up - v.down >= 2)
      .sort((a, b) => b[1].up - b[1].down - (a[1].up - a[1].down));
    for (const [key] of extras) {
      const [from, to] = key.split('>');
      const item = build(from, to);
      if (item) items.push(item);
    }
    // community votes first, then curated order
    const ranked = items
      .map((it, i) => ({ it, i }))
      .sort((a, b) => (b.it.votes ?? 0) - (a.it.votes ?? 0) || a.i - b.i)
      .map((x) => x.it)
      .slice(0, limit);
    return ok({ items: ranked, meta: { engine: 'rules' } }, { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } });
  },
  { auth: 'none', rateLimit: { key: 'subs:popular', limit: 60, windowSec: 60 } }
);
