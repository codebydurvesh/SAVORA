/**
 * Bounded best-first search over the substitution graph (weighted BFS).
 *
 * Edge quality   q(e) = confidence(e) * (1 - 0.11*flavour(e) - 0.09*texture(e))            in (0, 1)
 * Path quality   Q(path) = prod q(e_i) * LAMBDA^(hops-1)                                    (score decay per extra hop)
 *
 * Maximising a product of factors in (0,1] is the same as a shortest-path problem on weights -ln q >= 0
 * (max-product semiring), so the layered relaxation below is Dijkstra with a hop cap H. Per query:
 * O(b + b^2) edge relaxations for H = 2 with branching factor b ~ 4-8, further cut by the MIN_Q prune.
 * A direct 1-hop edge always beats an equal-quality 2-hop path (the tie-break prefers fewer hops).
 *
 * Context sets are intersected along the path: a 2-hop path is only usable in contexts BOTH edges support.
 * Paths with an explicit per-unit conversion (`per`) are never chained: count conversions do not compose.
 */
import type { Candidate, Context, EdgeSpec } from '../types';
import { CONTEXTS } from '../types';
import { getNode, outgoing } from './graph';

export const LAMBDA = 0.75;
export const MIN_Q = 0.12;

export function edgeQuality(e: { confidence: number; flavour: number; texture: number }): number {
  return e.confidence * (1 - 0.11 * e.flavour - 0.09 * e.texture);
}

interface PathState {
  nodeId: string;
  q: number;
  ratio: number;
  per?: string;
  ctx: Context[];
  flavour: number;
  texture: number;
  path: string[];
  notes: string[];
  edges: EdgeSpec[];
}

export function findCandidates(srcId: string, opts: { maxHops?: 1 | 2; lambda?: number; minQ?: number } = {}): Candidate[] {
  const maxHops = opts.maxHops ?? 2;
  const lambda = opts.lambda ?? LAMBDA;
  const minQ = opts.minQ ?? MIN_Q;
  if (!getNode(srcId)) return [];

  const best = new Map<string, PathState>();
  let frontier: PathState[] = [
    { nodeId: srcId, q: 1, ratio: 1, ctx: [...CONTEXTS], flavour: 0, texture: 0, path: [srcId], notes: [], edges: [] },
  ];

  for (let hop = 1; hop <= maxHops; hop++) {
    const next: PathState[] = [];
    for (const p of frontier) {
      for (const e of outgoing(p.nodeId)) {
        if (e.to === srcId || p.path.includes(e.to)) continue;
        if (hop > 1 && (p.per || e.per)) continue;
        const q = p.q * edgeQuality(e) * (hop > 1 ? lambda : 1);
        if (q < minQ) continue;
        const ctx = p.ctx.filter((c) => e.contexts.includes(c));
        if (ctx.length === 0) continue;
        const cand: PathState = {
          nodeId: e.to,
          q,
          ratio: Math.round(p.ratio * e.ratio * 1000) / 1000,
          per: hop === 1 ? e.per : undefined,
          ctx,
          flavour: Math.min(3, p.flavour + e.flavour),
          texture: Math.min(3, p.texture + e.texture),
          path: [...p.path, e.to],
          notes: [...p.notes, e.note],
          edges: [...p.edges, e],
        };
        const cur = best.get(e.to);
        if (!cur || cand.q > cur.q + 1e-9 || (Math.abs(cand.q - cur.q) <= 1e-9 && cand.path.length < cur.path.length)) {
          best.set(e.to, cand);
          next.push(cand);
        }
      }
    }
    frontier = next;
  }

  const out: Candidate[] = [];
  for (const p of best.values()) {
    const node = getNode(p.nodeId);
    if (!node) continue;
    const hops = (p.path.length - 1) as 1 | 2;
    out.push({
      node,
      ratio: p.ratio,
      per: p.per,
      contexts: p.ctx,
      flavour: p.flavour,
      texture: p.texture,
      q: p.q,
      confidence: Math.round(p.edges.reduce((a, e) => a * e.confidence, 1) * (hops > 1 ? lambda : 1) * 100) / 100,
      hops,
      path: p.path,
      source: 'graph',
      directEdge: hops === 1 ? p.edges[0] : undefined,
      notes: hops === 1 ? p.notes[0] : `Via ${getNode(p.path[1])?.name ?? 'an intermediate swap'}: ${p.notes[1]}`,
    });
  }
  return out.sort((a, b) => b.q - a.q || a.hops - b.hops || a.node.name.localeCompare(b.node.name));
}
