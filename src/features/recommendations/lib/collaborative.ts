/**
 * Item-item collaborative filtering over implicit feedback (pure).
 *
 *   cell w_ui = affinity a(u,i) when a >= 1 (a live like / save / cook)
 *   user weight (inverse user frequency, Breese et al. 1998)   iuf_u = 1 / ln(2 + k_u)      k_u = #items of u
 *   sim(i,j) = [ sum_u iuf_u w_ui w_uj / (sqrt(sum_u iuf_u w_ui^2) * sqrt(sum_u iuf_u w_uj^2)) ] * n / (n + 2)
 *              (weighted cosine x shrinkage, n = |U_i n U_j|, so a one-user coincidence is damped)
 *   cf(c | H) = sum_{j in H} a_j sim(j, c) / sum_{j in H} a_j
 *
 * Rows sim(j, .) are computed lazily for the user's history only (no N x N matrix):
 * O(sum_{j in H} sum_{u in U_j} k_u).
 */
import { CF_MIN, affinityMap, groupByUser, type InteractionEvent } from './signals';

export interface CfIndex {
  itemUsers: Map<string, Map<string, number>>;
  userItems: Map<string, Map<string, number>>;
  iuf: Map<string, number>;
  /** sqrt(sum_u iuf_u w_ui^2) per item */
  norm: Map<string, number>;
}

export const SHRINKAGE = 2;

export function buildCfIndex(events: InteractionEvent[], now: number): CfIndex {
  const itemUsers = new Map<string, Map<string, number>>();
  const userItems = new Map<string, Map<string, number>>();
  for (const [user, list] of groupByUser(events)) {
    const cells = new Map<string, number>();
    for (const [recipe, a] of affinityMap(list, now)) if (a >= CF_MIN) cells.set(recipe, a);
    if (cells.size === 0) continue;
    userItems.set(user, cells);
    for (const [recipe, a] of cells) {
      let users = itemUsers.get(recipe);
      if (!users) itemUsers.set(recipe, (users = new Map()));
      users.set(user, a);
    }
  }
  const iuf = new Map<string, number>();
  for (const [user, items] of userItems) iuf.set(user, 1 / Math.log(2 + items.size));
  const norm = new Map<string, number>();
  for (const [recipe, users] of itemUsers) {
    let s = 0;
    for (const [user, w] of users) s += (iuf.get(user) ?? 1) * w * w;
    norm.set(recipe, Math.sqrt(s));
  }
  return { itemUsers, userItems, iuf, norm };
}

/** sim(j, .) for one item: Map<otherItem, similarity>. */
export function cfRow(index: CfIndex, item: string): Map<string, number> {
  const out = new Map<string, number>();
  const users = index.itemUsers.get(item);
  const nj = index.norm.get(item);
  if (!users || !nj) return out;
  const acc = new Map<string, { sum: number; n: number }>();
  for (const [user, wj] of users) {
    const f = index.iuf.get(user) ?? 1;
    const items = index.userItems.get(user);
    if (!items) continue;
    for (const [other, wo] of items) {
      if (other === item) continue;
      const cell = acc.get(other);
      if (cell) {
        cell.sum += f * wj * wo;
        cell.n++;
      } else acc.set(other, { sum: f * wj * wo, n: 1 });
    }
  }
  for (const [other, { sum, n }] of acc) {
    const no = index.norm.get(other);
    if (!no) continue;
    out.set(other, (sum / (nj * no)) * (n / (n + SHRINKAGE)));
  }
  return out;
}

export interface CfResult {
  scores: Map<string, number>;
  /** the history item that contributed most to each candidate (for "Cooks who liked X also liked this") */
  seed: Map<string, { id: string; contribution: number }>;
}

/** cf(c | H) for every candidate reachable from the history. `history` = [{ id, a }] with a >= CF_MIN. */
export function cfScores(index: CfIndex, history: { id: string; a: number }[]): CfResult {
  const scores = new Map<string, number>();
  const seed = new Map<string, { id: string; contribution: number }>();
  const total = history.reduce((s, h) => s + h.a, 0);
  if (total <= 0) return { scores, seed };
  for (const h of history) {
    for (const [c, sim] of cfRow(index, h.id)) {
      const contribution = h.a * sim;
      scores.set(c, (scores.get(c) ?? 0) + contribution / total);
      const best = seed.get(c);
      if (!best || contribution > best.contribution) seed.set(c, { id: h.id, contribution });
    }
  }
  return { scores, seed };
}
