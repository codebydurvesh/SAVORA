/**
 * Offline leave-one-out evaluation (pure). For every user with >= 3 positive recipes the most recent positive is held
 * out: ALL of that user's events on it are removed from the CF matrix, popularity and exploration counts (no leakage),
 * every strategy ranks the remaining recipes, and we record where the held-out recipe landed.
 *   HitRate@10, MRR, NDCG@10 (one relevant item: 1/log2(rank+1)), catalogue coverage, intra-list diversity (1 - mean pairwise cosine)
 * Strategies: popularity | content | cf | hybrid | hybrid + MMR. O(U * (E + N*L)).
 */
import type { EvaluationResponse } from '../types';
import { mmr, PRESETS } from './fusion';
import { byScore, eligible, poolOf, prepareUser, scorePool, simBetween, withEvents, type RecModel, type UserSignals } from './recommender';
import { POSITIVE_MIN, affinityMap, groupByUser } from './signals';

const K = 10;
const STRATEGIES = ['popularity', 'content', 'cf', 'hybrid', 'hybrid + MMR'] as const;
type Strategy = (typeof STRATEGIES)[number];

function rank(model: RecModel, user: UserSignals, strategy: Strategy, now: number): string[] {
  const ctx = prepareUser(model, user, now);
  const { list } = eligible(model, ctx, { excludeSeen: true });
  const sp = scorePool(model, ctx, poolOf(list, ctx), 'balanced');
  const by = (f: (s: (typeof sp.scored)[number]) => number) =>
    [...sp.scored].sort((a, b) => f(b) - f(a) || a.id.localeCompare(b.id)).map((s) => s.id);
  switch (strategy) {
    case 'popularity':
      return by((s) => model.popularity.get(s.id) ?? 0);
    case 'content':
      return by((s) => s.components.content);
    case 'cf':
      return by((s) => s.components.cf);
    case 'hybrid':
      return [...sp.scored].sort(byScore).map((s) => s.id);
    case 'hybrid + MMR': {
      const sorted = [...sp.scored].sort(byScore);
      const head = mmr(sorted.slice(0, K * 3), K, PRESETS.balanced.lambda, simBetween(model)).map((s) => s.id);
      return [...head, ...sorted.map((s) => s.id).filter((id) => !head.includes(id))];
    }
  }
}

export function evaluate(model: RecModel, opts: { maxUsers?: number; now?: number } = {}): EvaluationResponse {
  const now = opts.now ?? model.now;
  const sim = simBetween(model);
  const perUser = [...groupByUser(model.events)].sort((a, b) => a[0].localeCompare(b[0]));

  const acc = Object.fromEntries(STRATEGIES.map((s) => [s, { hits: 0, rr: 0, ndcg: 0, div: 0, seen: new Set<string>() }])) as Record<
    Strategy,
    { hits: number; rr: number; ndcg: number; div: number; seen: Set<string> }
  >;
  let evaluated = 0;
  for (const [userId, events] of perUser) {
    if (evaluated >= (opts.maxUsers ?? 60)) break;
    const aff = affinityMap(events, now);
    const positives = [...aff].filter(([id, a]) => a >= POSITIVE_MIN && model.recipes.has(id));
    if (positives.length < 3) continue;
    const latest = new Map<string, number>();
    for (const e of events) if (positives.some(([id]) => id === e.recipe) && e.type !== 'view') latest.set(e.recipe, Math.max(latest.get(e.recipe) ?? 0, e.at));
    const heldOut = [...latest].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    if (!heldOut) continue;

    const rest = model.events.filter((e) => !(e.user === userId && e.recipe === heldOut));
    const m2 = withEvents(model, rest, now);
    const user: UserSignals = { id: userId, events: events.filter((e) => e.recipe !== heldOut), profile: null, pantry: [] };
    evaluated++;
    for (const strategy of STRATEGIES) {
      const ranked = rank(m2, user, strategy, now);
      const pos = ranked.indexOf(heldOut) + 1;
      const a = acc[strategy];
      if (pos > 0) a.rr += 1 / pos;
      if (pos > 0 && pos <= K) {
        a.hits++;
        a.ndcg += 1 / Math.log2(pos + 1);
      }
      const top = ranked.slice(0, K);
      top.forEach((id) => a.seen.add(id));
      let pairs = 0;
      let simSum = 0;
      for (let i = 0; i < top.length; i++) {
        for (let j = i + 1; j < top.length; j++) {
          simSum += sim(top[i], top[j]);
          pairs++;
        }
      }
      a.div += pairs ? 1 - simSum / pairs : 0;
    }
  }

  const n = Math.max(1, evaluated);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return {
    users: perUser.length,
    heldOut: evaluated,
    strategies: STRATEGIES.map((name) => ({
      name,
      hitRate10: r(acc[name].hits / n),
      mrr: r(acc[name].rr / n),
      ndcg10: r(acc[name].ndcg / n),
      coverage: r(acc[name].seen.size / Math.max(1, model.recipes.size)),
      diversity: r(acc[name].div / n),
    })),
    note: 'Leave-one-out on the interactions currently in the database (seeded demo data on a fresh install). Small catalogues make absolute numbers optimistic; compare the strategies with each other.',
  };
}
