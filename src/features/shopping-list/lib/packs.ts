import type { FoodItem } from '@/lib/food/types';
import { packSpecFor } from '../data/packSizes';
import { packPrice, priceQty } from './pricing';
import type { BaseUnit, EngineEnv, PackPart, PackPlan } from './types';
import { formatQuantity, round2 } from './units';

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const DP_CAP = 2000;

export interface CoverResult {
  parts: PackPart[];
  /** INR */
  cost: number;
  /** base units bought (>= need) */
  bought: number;
}

/**
 * Minimum-cost cover (unbounded covering knapsack). Choose pack counts n_i so that sum(n_i * size_i) >= need,
 * minimising (cost, units bought, number of packs) lexicographically.
 *
 *   step = gcd(sizes); w_i = size_i / step; T = ceil(need / step)
 *   best[t] = min over i of best[max(0, t - w_i)] + (price_i, w_i, 1)          O(T * K), K <= 5 packs
 * Huge needs (T > 2000) take the largest pack greedily first so the table stays bounded.
 */
export function coverWithPacks(need: number, packs: { size: number; price: number }[]): CoverResult {
  const cleaned = new Map<number, number>();
  for (const p of packs) {
    const size = Math.round(p.size);
    if (size <= 0) continue;
    const price = Math.round(p.price * 100);
    cleaned.set(size, Math.min(cleaned.get(size) ?? Infinity, price));
  }
  const sizes = [...cleaned.keys()].sort((a, b) => a - b);
  if (!(need > 0) || sizes.length === 0) return { parts: [], cost: 0, bought: 0 };

  const step = sizes.reduce(gcd);
  const w = sizes.map((s) => s / step);
  const price = sizes.map((s) => cleaned.get(s) as number);
  let T = Math.ceil(need / step - 1e-9);

  const maxIdx = w.indexOf(Math.max(...w));
  let preCount = 0;
  if (T > DP_CAP) {
    preCount = Math.floor((T - DP_CAP / 2) / w[maxIdx]);
    T -= preCount * w[maxIdx];
  }

  const cost = new Array<number>(T + 1).fill(Infinity);
  const bought = new Array<number>(T + 1).fill(0);
  const count = new Array<number>(T + 1).fill(0);
  const choice = new Array<number>(T + 1).fill(-1);
  cost[0] = 0;
  for (let t = 1; t <= T; t++) {
    for (let i = 0; i < sizes.length; i++) {
      const prev = Math.max(0, t - w[i]);
      const c = cost[prev] + price[i];
      const b = bought[prev] + w[i];
      const k = count[prev] + 1;
      if (c < cost[t] || (c === cost[t] && (b < bought[t] || (b === bought[t] && k < count[t])))) {
        cost[t] = c;
        bought[t] = b;
        count[t] = k;
        choice[t] = i;
      }
    }
  }

  const tally = new Map<number, number>();
  for (let t = T; t > 0; ) {
    const i = choice[t];
    tally.set(sizes[i], (tally.get(sizes[i]) ?? 0) + 1);
    t = Math.max(0, t - w[i]);
  }
  if (preCount) tally.set(sizes[maxIdx], (tally.get(sizes[maxIdx]) ?? 0) + preCount);

  const parts = [...tally.entries()].map(([size, c]) => ({ size, count: c })).sort((a, b) => b.size - a.size);
  const totalCost = (cost[T] + preCount * price[maxIdx]) / 100;
  const totalBought = parts.reduce((s, p) => s + p.size * p.count, 0);
  return { parts, cost: round2(totalCost), bought: totalBought };
}

function sizeLabel(size: number, unit: BaseUnit): string {
  if (unit === 'piece') return size === 1 ? 'pc' : `${size}-pack`;
  return formatQuantity(size, unit);
}

export function packLabel(parts: PackPart[], unit: BaseUnit, loose: boolean, bought: number): string {
  if (loose) return unit === 'piece' ? `${bought} ${bought === 1 ? 'pc' : 'pcs'}` : `~${formatQuantity(bought, unit)} loose`;
  return parts.map((p) => `${p.count} × ${sizeLabel(p.size, unit)}`).join(' + ');
}

export interface Purchase {
  pack: PackPlan;
  cost: number;
  priced: boolean;
  estimated: boolean;
}

/** What to buy for `need` base units of `food`: pack mix (or loose weight), its price and the leftover. */
export function planPurchase(need: number, unit: BaseUnit, food: FoodItem | null, env: EngineEnv): Purchase {
  const spec = packSpecFor(food, unit, need);
  if (spec.loose || spec.sizes.length === 0) {
    const step = spec.step ?? 1;
    const steps = Math.max(1, Math.ceil(need / step - 1e-9));
    const bought = round2(steps * step);
    const price = priceQty(food, bought, unit, env);
    return {
      pack: { label: packLabel([], unit, true, bought), size: step, count: steps, loose: true, bought, leftover: round2(Math.max(0, bought - need)) },
      cost: price.cost,
      priced: price.priced,
      estimated: price.estimated,
    };
  }
  const cover = coverWithPacks(
    need,
    spec.sizes.map((size) => ({ size, price: packPrice(food, size, unit, env) }))
  );
  const biggest = cover.parts[0] ?? { size: spec.sizes[0], count: 1 };
  const count = cover.parts.reduce((s, p) => s + p.count, 0);
  const base = priceQty(food, cover.bought, unit, env);
  return {
    pack: {
      label: packLabel(cover.parts, unit, false, cover.bought),
      size: biggest.size,
      count,
      loose: false,
      bought: cover.bought,
      leftover: round2(Math.max(0, cover.bought - need)),
    },
    cost: cover.cost,
    priced: base.priced,
    estimated: base.estimated,
  };
}
