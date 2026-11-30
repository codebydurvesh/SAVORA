/**
 * Weighted score fusion, cold-start blending, MMR diversity re-ranking and human-readable reasons (pure).
 *
 *   s_k  = robustScale(x_k)  for content / cf / popularity   (x / max(q90 of positives, floor), clipped to 1)
 *   w    = preset(mode); confidence c = 1 - exp(-nEff/4); content & cf are multiplied by c and the freed mass goes
 *          70% to popularity, 30% to exploration; signals that are all-zero (no pantry, no CF overlap, no taste
 *          vector) are dropped and the remaining weights renormalised to sum to 1
 *   score = sum_k w_k s_k          contribution_k = w_k s_k
 *   MMR   = argmax  lambda * score/top - (1 - lambda) * max_{s in S} cos(c, s)        O(K * M * L)
 */
import { SIGNAL_KEYS, type Components, type PantryMatchInfo, type RecMode, type RecReason, type SignalKey } from '../types';

export interface Preset {
  w: Components;
  lambda: number;
}

export const PRESETS: Record<RecMode, Preset> = {
  balanced: { w: { content: 0.32, cf: 0.25, popularity: 0.13, pantry: 0.22, explore: 0.08 }, lambda: 0.75 },
  pantry: { w: { content: 0.15, cf: 0.1, popularity: 0.05, pantry: 0.65, explore: 0.05 }, lambda: 0.85 },
  trending: { w: { content: 0.05, cf: 0.1, popularity: 0.75, pantry: 0, explore: 0.1 }, lambda: 0.9 },
  explore: { w: { content: 0.2, cf: 0.15, popularity: 0.1, pantry: 0.1, explore: 0.45 }, lambda: 0.5 },
};

export const zeroComponents = (): Components => ({ content: 0, cf: 0, popularity: 0, pantry: 0, explore: 0 });

/** Confidence in the personal signals: 1 - exp(-nEff / 4). One like (a=3) -> 0.53, three likes -> 0.95. */
export const confidenceOf = (nEff: number): number => 1 - Math.exp(-Math.max(0, nEff) / 4);

export function blendWeights(
  mode: RecMode,
  nEff: number,
  present: Record<SignalKey, boolean>
): { weights: Components; confidence: number } {
  const confidence = confidenceOf(nEff);
  const w: Components = { ...PRESETS[mode].w };
  const freed = (w.content + w.cf) * (1 - confidence);
  w.content *= confidence;
  w.cf *= confidence;
  w.popularity += 0.7 * freed;
  w.explore += 0.3 * freed;
  for (const k of SIGNAL_KEYS) if (!present[k]) w[k] = 0;
  const sum = SIGNAL_KEYS.reduce((s, k) => s + w[k], 0);
  if (sum <= 0) return { weights: { ...zeroComponents(), explore: 1 }, confidence };
  for (const k of SIGNAL_KEYS) w[k] /= sum;
  return { weights: w, confidence };
}

/** Robust scaling to [0,1]: divide by the 90th percentile of the positive values (but never by less than `floor`). */
export function robustScale(values: number[], floor = 1e-9): number[] {
  const pos = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (pos.length === 0) return values.map(() => 0);
  const q90 = pos[Math.floor(0.9 * (pos.length - 1))];
  const denom = Math.max(q90, floor);
  return values.map((v) => (v > 0 ? Math.min(1, v / denom) : 0));
}

export const SCALE_FLOOR: Partial<Record<SignalKey, number>> = { content: 0.25, cf: 0.08, popularity: 0.15 };

export function fuse(c: Components, w: Components): { score: number; contributions: Components } {
  const contributions = zeroComponents();
  let score = 0;
  for (const k of SIGNAL_KEYS) {
    contributions[k] = w[k] * c[k];
    score += contributions[k];
  }
  return { score, contributions };
}

/** Maximal Marginal Relevance greedy re-ranking. `cands` must already be sorted by score desc. */
export function mmr<T extends { id: string; score: number }>(
  cands: T[],
  k: number,
  lambda: number,
  sim: (a: string, b: string) => number
): T[] {
  if (cands.length === 0 || k <= 0) return [];
  if (lambda >= 1) return cands.slice(0, k);
  const top = cands[0].score || 1;
  const remaining = [...cands];
  const picked: T[] = [];
  const maxSim = new Map<string, number>();
  while (picked.length < k && remaining.length > 0) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i];
      const val = lambda * (c.score / top) - (1 - lambda) * (maxSim.get(c.id) ?? 0);
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    const [chosen] = remaining.splice(bestIdx, 1);
    picked.push(chosen);
    for (const c of remaining) {
      const s = sim(c.id, chosen.id);
      if (s > (maxSim.get(c.id) ?? 0)) maxSim.set(c.id, s);
    }
  }
  return picked;
}

export interface ReasonCtx {
  contributions: Components;
  contentSeed?: { title: string; cos: number };
  topTerms: string[];
  cfSeedTitle?: string;
  trendingCount: number;
  pantry?: PantryMatchInfo;
  cuisineMatch?: string;
}

/** Up to 3 reasons, ordered by how much each signal contributed (the largest always qualifies, others need >= 0.04). */
export function buildReasons(ctx: ReasonCtx): RecReason[] {
  const ranked = SIGNAL_KEYS.map((k) => ({ k, v: ctx.contributions[k] }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  const out: RecReason[] = [];
  const add = (r: RecReason) => {
    if (!out.some((o) => o.kind === r.kind)) out.push(r);
  };
  ranked.forEach(({ k, v }, i) => {
    if (i > 0 && v < 0.04) return;
    switch (k) {
      case 'content':
        if (ctx.contentSeed && ctx.contentSeed.cos >= 0.25) add({ kind: 'content', text: `Because you liked ${ctx.contentSeed.title}` });
        else if (ctx.cuisineMatch) add({ kind: 'preference', text: `Matches your ${ctx.cuisineMatch} preference` });
        else if (ctx.topTerms.length) add({ kind: 'content', text: `Matches your taste for ${ctx.topTerms.slice(0, 2).join(', ')}` });
        break;
      case 'cf':
        if (ctx.cfSeedTitle) add({ kind: 'cf', text: `Cooks who liked ${ctx.cfSeedTitle} also liked this` });
        break;
      case 'popularity':
        add({
          kind: 'popular',
          text: ctx.trendingCount >= 2 ? `Trending: ${ctx.trendingCount} cooks this week` : 'Popular with the community',
        });
        break;
      case 'pantry':
        if (ctx.pantry && ctx.pantry.matched.length > 0) {
          const e = ctx.pantry.expiringSoon.length;
          add({
            kind: 'pantry',
            text:
              ctx.pantry.coverage >= 0.9
                ? 'You can cook this now'
                : `Uses ${ctx.pantry.matched.length} of your pantry items${e ? ` (${e} expiring soon)` : ''}`,
          });
        }
        break;
      case 'explore':
        add({ kind: 'explore', text: 'Something new to try' });
        break;
    }
  });
  return out.slice(0, 3);
}
