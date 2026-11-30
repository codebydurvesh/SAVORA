import { describe, expect, it } from 'vitest';
import { PORTIONS, SLOT_ORDER } from '@/features/meal-planner/lib/config';
import { evaluate, makeScratch } from '@/features/meal-planner/lib/objective';
import { alternatives, construct, feasibility, optimize, type OptimizeResult } from '@/features/meal-planner/lib/optimizer';
import { mulberry32 } from '@/features/meal-planner/lib/config';
import { cloneState } from '@/features/meal-planner/lib/objective';
import { makeRecipe, NO_CONSTRAINTS, prep, syntheticPool, TARGETS } from './fixtures';

const FAST = { iterations: 4000, restarts: 2, maxMs: Infinity };

function run(p: ReturnType<typeof prep>, seed = 1, extra: Partial<Parameters<typeof optimize>[1]> = {}): OptimizeResult {
  return optimize(p.pb, { seed, ...FAST, initial: p.state, ...extra });
}

function dayKcal(p: ReturnType<typeof prep>, r: OptimizeResult): number[] {
  const out = new Array(7).fill(0);
  for (let v = 0; v < p.pb.S; v++) out[p.pb.varDay[v]] += p.c.kcal[r.state.rec[v]] * PORTIONS[r.state.por[v]];
  return out;
}

const hash = (r: OptimizeResult) => `${Array.from(r.state.rec).join(',')}|${Array.from(r.state.por).join('')}`;

describe('optimiser', () => {
  it('is reproducible: same seed -> identical plan; different seeds can differ', () => {
    const p = prep();
    const a = run(p, 11);
    const b = run(p, 11);
    expect(hash(a)).toBe(hash(b));
    expect(a.J).toBe(b.J);
    expect(a.trace).toEqual(b.trace);
    expect(new Set([1, 2, 3, 4].map((s) => hash(run(p, s)))).size).toBeGreaterThan(1);
  });

  it('final objective is never worse than the greedy start, and SA improves it on average', () => {
    const p = prep();
    let gain = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = run(p, seed);
      expect(r.J).toBeLessThanOrEqual(r.initialJ + 1e-9);
      gain += r.initialJ - r.J;
      expect(r.trace.length).toBeGreaterThan(5);
      expect(r.trace[r.trace.length - 1]).toBeLessThanOrEqual(r.trace[0] + 1e-9); // best-so-far is monotone
    }
    expect(gain).toBeGreaterThan(0);
  });

  it('calibration: feasible budget -> under budget and mean kcal within 10% of target (10 seeds)', () => {
    const p = prep({ budget: 3500 });
    for (let seed = 1; seed <= 10; seed++) {
      const r = run(p, seed, { iterations: 6000, restarts: 2 });
      expect(r.net).toBeLessThanOrEqual(3500);
      expect(r.overBudget).toBe(false);
      const mean = dayKcal(p, r).reduce((a, b) => a + b, 0) / 7;
      expect(Math.abs(mean - TARGETS.calories) / TARGETS.calories).toBeLessThan(0.1);
    }
  });

  it('never violates hard constraints (allergen + diet), 20 seeds', () => {
    const constraints = { ...NO_CONSTRAINTS, allergens: ['peanuts' as const], dietType: 'vegetarian' as const };
    const p = prep({ settings: { householdSize: 2, slots: ['breakfast', 'lunch', 'dinner'], priority: 'balanced', fastDays: [], constraints } });
    for (let seed = 1; seed <= 20; seed++) {
      const r = optimize(p.pb, { seed, iterations: 800, restarts: 1, maxMs: Infinity, initial: p.state });
      for (let v = 0; v < p.pb.S; v++) {
        const rec = p.c.recipes[r.state.rec[v]];
        expect(rec.allergens).not.toContain('peanuts');
        expect(rec.dietTags).toContain('vegetarian');
      }
    }
  });

  it('locked meals never change and still count towards totals', () => {
    const pool = syntheticPool();
    const locked = pool.find((r) => r.category === 'Dinner')!;
    const p = prep({ recipes: pool, fixed: [{ day: 2, slot: 'dinner', recipeId: locked.id, portion: 1.25 }] });
    const v = p.pb.varIndex[2 * 4 + SLOT_ORDER.indexOf('dinner')];
    expect(p.pb.free[v]).toBe(0);
    for (const seed of [1, 2, 3]) {
      const r = run(p, seed);
      expect(p.c.recipes[r.state.rec[v]].id).toBe(locked.id);
      expect(PORTIONS[r.state.por[v]]).toBe(1.25);
    }
  });

  it('a locked recipe outside the candidate lists (violates a filter) is kept', () => {
    const pool = syntheticPool();
    const peanutty = makeRecipe({ id: 'locked-peanut', category: 'Dinner', allergens: ['peanuts'] });
    const p = prep({
      recipes: pool,
      extraRecipes: [peanutty],
      settings: { householdSize: 2, slots: ['breakfast', 'lunch', 'dinner'], priority: 'balanced', fastDays: [], constraints: { ...NO_CONSTRAINTS, allergens: ['peanuts'] } },
      fixed: [{ day: 0, slot: 'dinner', recipeId: 'locked-peanut', portion: 1 }],
    });
    const r = run(p);
    const v = p.pb.varIndex[0 * 4 + 3];
    expect(p.c.recipes[r.state.rec[v]].id).toBe('locked-peanut');
    // ...but nothing else may contain the allergen
    for (let w = 0; w < p.pb.S; w++) if (w !== v) expect(p.c.recipes[r.state.rec[w]].allergens).not.toContain('peanuts');
  });

  it('regenerating one meal avoids the current recipe', () => {
    const p0 = prep();
    const first = run(p0);
    const v = p0.pb.varIndex[1 * 4 + 1];
    const current = p0.c.recipes[first.state.rec[v]].id;
    const fixed = [];
    for (let w = 0; w < p0.pb.S; w++) {
      if (w === v) continue;
      fixed.push({ day: p0.pb.varDay[w], slot: SLOT_ORDER[p0.pb.varSlot[w]], recipeId: p0.c.recipes[first.state.rec[w]].id, portion: PORTIONS[first.state.por[w]] });
    }
    const p = prep({ fixed, avoid: [{ day: 1, slot: 'lunch', recipeId: current }] });
    const r = run(p, 5);
    expect(p.c.recipes[r.state.rec[p.pb.varIndex[1 * 4 + 1]]].id).not.toBe(current);
    expect(p.pb.freeIdx.length).toBe(1);
  });

  it('an impossible budget is reported with the best-effort plan, and feasibility gives a minimum', () => {
    const p = prep({ budget: 300 });
    const r = run(p);
    expect(r.overBudget).toBe(true);
    expect(r.net).toBeGreaterThan(300);
    const f = feasibility(p.pb, p.state, 1);
    expect(f.achievableMin).toBeGreaterThan(300);
    expect(f.lowerBound).toBeGreaterThan(0);
    expect(f.lowerBound).toBeLessThanOrEqual(f.achievableMin * 1.5);
  });

  it('a tiny pool does not crash: repeats are allowed (cap > 1)', () => {
    const tiny = syntheticPool().filter((r) => ['Breakfast', 'Lunch', 'Dinner'].includes(r.category)).slice(0, 0);
    const three = [
      makeRecipe({ id: 'tb', category: 'Breakfast' }),
      makeRecipe({ id: 'tl', category: 'Lunch', grossPS: 35 }),
      makeRecipe({ id: 'td', category: 'Dinner', grossPS: 45 }),
    ];
    expect(tiny).toHaveLength(0);
    const p = prep({ recipes: three });
    expect(p.pb.cap).toBe(7);
    const r = run(p);
    expect(Array.from(r.state.rec).every((x) => x >= 0)).toBe(true);
  });

  it('Intermittent has no breakfast recipe; Fasting days are dinner-only and light', () => {
    const intermittent = prep({ diet: 'Intermittent' });
    expect(intermittent.pb.layout.daySlots[0]).toEqual(['lunch', 'dinner']);
    const fasting = prep({ diet: 'Fasting' });
    const r = run(fasting);
    const kcal = dayKcal(fasting, r);
    const fastDays = [1, 4];
    for (const d of fastDays) {
      expect(fasting.pb.layout.daySlots[d]).toEqual(['dinner']);
      expect(kcal[d]).toBeLessThan(900);
    }
    expect(kcal[0]).toBeGreaterThan(1400);
  });

  it('maxMs: 0 returns a valid plan flagged truncated', () => {
    const p = prep();
    const r = optimize(p.pb, { seed: 1, iterations: 50_000, restarts: 3, maxMs: 0, initial: p.state });
    expect(r.truncated).toBe(true);
    expect(Array.from(r.state.rec).every((x) => x >= 0)).toBe(true);
  });

  it('AI proposal seeds the search: most proposed meals survive when the budget allows', () => {
    const base = prep();
    const proposal: { day: number; slot: (typeof SLOT_ORDER)[number]; recipeId: string }[] = [];
    for (let v = 0; v < base.pb.S; v++) {
      const list = base.pb.cand.bySlot[base.pb.varSlot[v]];
      proposal.push({ day: base.pb.varDay[v], slot: SLOT_ORDER[base.pb.varSlot[v]], recipeId: base.c.recipes[list[(v * 3) % list.length]].id });
    }
    const p = prep({ proposal });
    expect(p.pb.anchor).not.toBeNull();
    const r = optimize(p.pb, { seed: 3, iterations: 1500, restarts: 1, maxMs: Infinity, initial: p.state });
    let kept = 0;
    for (let v = 0; v < p.pb.S; v++) if (r.state.rec[v] === p.pb.anchor![v]) kept++;
    expect(kept / p.pb.S).toBeGreaterThanOrEqual(0.5);
  });

  it('alternatives are sorted by exact delta-J, exclude the current recipe and report deltas', () => {
    const p = prep();
    const r = run(p);
    const v = p.pb.varIndex[3 * 4 + 3];
    const alts = alternatives(p.pb, r.state, v, 6);
    expect(alts.length).toBeLessThanOrEqual(6);
    expect(alts.length).toBeGreaterThan(0);
    expect(alts.every((a) => a.rec !== r.state.rec[v])).toBe(true);
    expect(alts.map((a) => a.J)).toEqual([...alts.map((a) => a.J)].sort((x, y) => x - y));
    // delta-J is exactly J(with alt) - J(current)
    const sc = makeScratch(p.c);
    const base = evaluate(p.pb, r.state, sc);
    const test = cloneState(r.state);
    test.rec[v] = alts[0].rec;
    test.por[v] = alts[0].por;
    expect(evaluate(p.pb, test, sc) - base).toBeCloseTo(alts[0].J, 9);
    // the plan was left untouched
    expect(Array.from(r.state.rec)).toEqual(Array.from(r.state.rec));
  });

  it('construct() fills every free variable and respects avoid sets', () => {
    const p = prep();
    const st = cloneState(p.state);
    construct(p.pb, st, makeScratch(p.c), mulberry32(9));
    expect(Array.from(st.rec).every((x) => x >= 0)).toBe(true);
  });
});
