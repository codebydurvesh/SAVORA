import { describe, expect, it } from 'vitest';
import { coverWithPacks, packLabel, planPurchase } from '@/features/shopping-list/lib/packs';
import { looseStep, packSpecFor } from '@/features/shopping-list/data/packSizes';
import { computeTotals } from '@/features/shopping-list/lib/pricing';
import { fixtureEnv, FIXTURE_FOODS } from './fixtures';

const food = (id: string) => FIXTURE_FOODS.find((f) => f.id === id)!;

/** exhaustive search over pack counts (small cases only) */
function bruteForce(need: number, packs: { size: number; price: number }[]): number {
  const max = Math.ceil(need / Math.min(...packs.map((p) => p.size))) + 1;
  let best = Infinity;
  const rec = (i: number, covered: number, cost: number) => {
    if (i === packs.length) {
      if (covered >= need) best = Math.min(best, cost);
      return;
    }
    for (let n = 0; n <= max; n++) rec(i + 1, covered + n * packs[i].size, cost + n * packs[i].price);
  };
  rec(0, 0, 0);
  return Math.round(best * 100) / 100;
}

describe('coverWithPacks (min-cost covering knapsack)', () => {
  it('matches brute force on random instances and always covers the need', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 200; n++) {
      const k = 1 + Math.floor(rnd() * 3);
      const packs = Array.from({ length: k }, () => ({ size: 1 + Math.floor(rnd() * 12), price: Math.round((1 + rnd() * 20) * 100) / 100 }));
      const need = 1 + Math.floor(rnd() * 30);
      const res = coverWithPacks(need, packs);
      expect(res.bought).toBeGreaterThanOrEqual(need);
      expect(res.cost).toBeCloseTo(bruteForce(need, packs), 2);
      expect(res.parts.reduce((s, p) => s + p.size * p.count, 0)).toBe(res.bought);
    }
  });

  it('breaks cost ties by units bought, then by pack count', () => {
    // 700 ml: 1 x 1000 (60) vs 2 x 500 (60): same cost and same bought -> fewer packs
    const r = coverWithPacks(700, [{ size: 500, price: 30 }, { size: 1000, price: 60 }]);
    expect(r.parts).toEqual([{ size: 1000, count: 1 }]);
    // cheaper-per-unit small packs win when they cost less
    const cheap = coverWithPacks(1000, [{ size: 500, price: 20 }, { size: 1000, price: 60 }]);
    expect(cheap.parts).toEqual([{ size: 500, count: 2 }]);
  });

  it('returns nothing for zero / negative need or no packs', () => {
    expect(coverWithPacks(0, [{ size: 5, price: 1 }])).toEqual({ parts: [], cost: 0, bought: 0 });
    expect(coverWithPacks(-3, [{ size: 5, price: 1 }]).parts).toEqual([]);
    expect(coverWithPacks(10, []).parts).toEqual([]);
  });

  it('stays bounded and correct for huge needs', () => {
    const t0 = Date.now();
    const r = coverWithPacks(5_000_000, [{ size: 1000, price: 60 }, { size: 5000, price: 250 }]);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.bought).toBeGreaterThanOrEqual(5_000_000);
    expect(r.bought - 5_000_000).toBeLessThan(5000);
  });
});

describe('planPurchase', () => {
  it('700 ml of milk -> one 1 L pack, leftover recorded', () => {
    const p = planPurchase(700, 'ml', food('milk'), fixtureEnv);
    expect(p.pack.label).toBe('1 × 1 L');
    expect(p.pack.bought).toBe(1000);
    expect(p.pack.leftover).toBe(300);
    expect(p.pack.loose).toBe(false);
    expect(p.priced).toBe(true);
  });

  it('7 eggs -> a 12-pack', () => {
    const p = planPurchase(7, 'piece', food('egg'), fixtureEnv);
    expect(p.pack.label).toBe('1 × 12-pack');
    expect(p.pack.leftover).toBe(5);
  });

  it('1.2 kg of rice -> 1 kg + 500 g or 2 x 1 kg depending on price, never under the need', () => {
    const p = planPurchase(1200, 'g', food('rice'), fixtureEnv);
    expect(p.pack.bought).toBeGreaterThanOrEqual(1200);
    expect(p.pack.leftover).toBe(p.pack.bought - 1200);
  });

  it('rounds loose produce up to a step', () => {
    expect(looseStep(300, 'g')).toBe(50);
    expect(looseStep(730, 'g')).toBe(100);
    expect(looseStep(3000, 'g')).toBe(250);
    expect(looseStep(2, 'piece')).toBe(1);
    const p = planPurchase(730, 'g', food('onion'), fixtureEnv);
    expect(p.pack.loose).toBe(true);
    expect(p.pack.bought).toBe(800);
    expect(p.pack.label).toBe('~800 g loose');
    expect(p.cost).toBeCloseTo(0.04 * 800, 2);
  });

  it('prices every pack mix consistently (cost covers what is bought)', () => {
    const p = planPurchase(450, 'g', food('cumin'), fixtureEnv);
    expect(p.pack.loose).toBe(false);
    expect(p.pack.bought).toBeGreaterThanOrEqual(450);
    expect(p.cost).toBeGreaterThan(0);
  });

  it('unknown foods are loose and unpriced', () => {
    const p = planPurchase(3, 'piece', null, fixtureEnv);
    expect(p.priced).toBe(false);
    expect(p.cost).toBe(0);
    expect(p.pack.bought).toBe(3);
  });

  it('labels mixed packs and piece packs', () => {
    expect(packLabel([{ size: 1000, count: 1 }, { size: 500, count: 1 }], 'g', false, 1500)).toBe('1 × 1 kg + 1 × 500 g');
    expect(packLabel([{ size: 6, count: 2 }], 'piece', false, 12)).toBe('2 × 6-pack');
    expect(packLabel([], 'piece', true, 1)).toBe('1 pc');
  });

  it('pack spec: eggs in pieces, milk in 500/1000, spices packaged, fresh herbs loose', () => {
    expect(packSpecFor(food('egg'), 'piece', 6).sizes).toEqual([6, 12, 30]);
    expect(packSpecFor(food('milk'), 'ml', 500).sizes).toEqual([500, 1000]);
    expect(packSpecFor(food('cumin'), 'g', 10).sizes).toEqual([50, 100, 200]);
    expect(packSpecFor(food('onion'), 'g', 10).loose).toBe(true);
    expect(packSpecFor(null, 'g', 10).loose).toBe(true);
  });
});

describe('computeTotals', () => {
  it('splits spend into needed vs waste, skips pantry items and counts unpriced', () => {
    const t = computeTotals([
      { inPantry: false, estimatedCost: 100, quantity: 700, pack: { bought: 1000 } as never, pantryValue: 0, priceSource: 'estimate', unquantified: false },
      { inPantry: true, estimatedCost: 0, quantity: 200, pack: undefined, pantryValue: 25, priceSource: 'none', unquantified: false },
      { inPantry: false, estimatedCost: 0, quantity: 3, pack: undefined, pantryValue: 0, priceSource: 'none', unquantified: false },
    ]);
    expect(t.estimatedCost).toBe(100);
    expect(t.itemCount).toBe(2);
    expect(t.neededCost).toBe(70);
    expect(t.wasteCost).toBe(30);
    expect(t.pantrySavings).toBe(25);
    expect(t.unpricedCount).toBe(1);
  });
});
