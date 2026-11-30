import { describe, expect, it } from 'vitest';
import { PORTION_ONE, WEIGHTS } from '@/features/meal-planner/lib/config';
import { breakdown, cloneState, evaluate, makeScratch } from '@/features/meal-planner/lib/objective';
import type { PantryBatch } from '@/features/meal-planner/lib/pool';
import { makeRecipe, prep } from './fixtures';

type Prepared = ReturnType<typeof prep>;

/** every variable takes recipe `pick(v)` at the natural portion */
function filled(p: Prepared, pick: (v: number) => number) {
  const st = cloneState(p.state);
  for (let v = 0; v < p.pb.S; v++) {
    st.rec[v] = pick(v);
    st.por[v] = PORTION_ONE;
  }
  return st;
}

const NUT = { saturatedFat: 0, cholesterol: 0, sugar: 5, sodium: 100 };

describe('objective terms', () => {
  it('nutrition term is ~0 when every day hits the target exactly', () => {
    const exact = [
      makeRecipe({ id: 'b', category: 'Breakfast', perServing: { ...NUT, calories: 500, protein: 22.5, carbs: 65, fat: 16.25, fiber: 25 } }),
      makeRecipe({ id: 'l', category: 'Lunch', perServing: { ...NUT, calories: 800, protein: 36, carbs: 104, fat: 26, fiber: 0 } }),
      makeRecipe({ id: 'd', category: 'Dinner', perServing: { ...NUT, calories: 700, protein: 31.5, carbs: 91, fat: 22.75, fiber: 0 } }),
    ];
    const p = prep({ recipes: exact });
    const idx = (id: string) => p.c.index.get(id)!;
    const st = filled(p, (v) => idx(['b', 'l', 'l', 'd'][p.pb.varSlot[v]]));
    const { comps } = breakdown(p.pb, st, makeScratch(p.c));
    expect(comps.nutrition).toBeLessThan(0.03);
  });

  it('nutrition term grows when portions are halved (calorie shortfall)', () => {
    const p = prep();
    const sc = makeScratch(p.c);
    const base = filled(p, (v) => p.pb.cand.bySlot[p.pb.varSlot[v]][0]);
    const small = cloneState(base);
    small.por.fill(0);
    expect(breakdown(p.pb, small, sc).comps.nutrition).toBeGreaterThan(breakdown(p.pb, base, sc).comps.nutrition);
  });

  it('budget term is a hinge: zero under budget, positive over it', () => {
    const p = prep();
    const sc = makeScratch(p.c);
    const st = filled(p, (v) => p.pb.cand.bySlot[p.pb.varSlot[v]][0]);
    expect(breakdown(p.pb, st, sc).comps.budget).toBe(0);
    p.pb.budget = 200;
    const over = breakdown(p.pb, st, sc);
    expect(over.comps.budget).toBeGreaterThan(1);
  });

  it('variety rises with repeats and adjacent repeats', () => {
    const p = prep();
    const sc = makeScratch(p.c);
    const varied = cloneState(p.state);
    const same = cloneState(p.state);
    for (let v = 0; v < p.pb.S; v++) {
      const list = p.pb.cand.bySlot[p.pb.varSlot[v]];
      varied.rec[v] = list[p.pb.varDay[v] % list.length];
      same.rec[v] = list[0];
      varied.por[v] = same.por[v] = PORTION_ONE;
    }
    expect(breakdown(p.pb, same, sc).comps.variety).toBeGreaterThan(breakdown(p.pb, varied, sc).comps.variety);
  });

  it('overlap rewards shared ingredients and ignores staples', () => {
    const mk = (id: string, foods: string[]) =>
      makeRecipe({
        id,
        category: 'Lunch',
        lines: foods.map((f) => ({ foodId: f, name: f, grams: 50, pricePerG: 0.05, category: f.startsWith('sp') ? 'spice_herb' : 'vegetable', staple: f.startsWith('sp') })),
      });
    const shared = [mk('a', ['x', 'y', 'sp1']), mk('b', ['x', 'y', 'sp2'])];
    const apart = [mk('a', ['x', 'y', 'sp1']), mk('b', ['p', 'q', 'sp1'])];
    const run = (recipes: ReturnType<typeof mk>[]) => {
      const p = prep({ recipes, slots: ['lunch'] });
      const st = filled(p, (v) => v % 2);
      return breakdown(p.pb, st, makeScratch(p.c)).comps.overlap;
    };
    expect(run(shared)).toBeGreaterThan(run(apart));
  });

  it('pantry: covered ingredients are free (FEFO) and an expired-by-then batch cannot serve later days', () => {
    const r = makeRecipe({
      id: 'a',
      category: 'Lunch',
      grossPS: 50,
      lines: [{ foodId: 'paneer', name: 'paneer', grams: 100, pricePerG: 0.4, category: 'dairy', staple: false }],
    });
    const batches: PantryBatch[] = [
      { foodId: 'paneer', name: 'Paneer', grams: 400, expiryDay: 1, urgency: 3 },
      { foodId: 'paneer', name: 'Paneer', grams: 400, expiryDay: 99, urgency: 1 },
    ];
    const withPantry = prep({ recipes: [r], slots: ['lunch'], batches });
    const without = prep({ recipes: [r], slots: ['lunch'] });
    const a = breakdown(withPantry.pb, filled(withPantry, () => 0), makeScratch(withPantry.c));
    const b = breakdown(without.pb, filled(without, () => 0), makeScratch(without.c));
    expect(b.savings).toBe(0);
    // 7 lunches x 100 g x 2 people = 1400 g needed, 800 g in stock -> 800 g free
    expect(a.savings).toBeCloseTo(800 * 0.4, 5);
    expect(a.net).toBeCloseTo(a.gross - 320, 5);
    expect(a.comps.pantry).toBeGreaterThan(0.9);

    const urgentOnly = prep({ recipes: [r], slots: ['lunch'], batches: [batches[0]] });
    const c = breakdown(urgentOnly.pb, filled(urgentOnly, () => 0), makeScratch(urgentOnly.c));
    expect(c.savings).toBeCloseTo(2 * 2 * 100 * 0.4, 5); // only days 0 and 1 can use it
  });

  it('is pure and decomposes into its weighted components', () => {
    const p = prep();
    const sc = makeScratch(p.c);
    const st = filled(p, (v) => p.pb.cand.bySlot[p.pb.varSlot[v]][v % 3]);
    const j1 = evaluate(p.pb, st, sc);
    expect(evaluate(p.pb, st, sc)).toBe(j1);
    const bd = breakdown(p.pb, st, sc);
    expect(bd.J).toBe(j1);
    const w = WEIGHTS.balanced;
    const k = bd.comps;
    const recomposed = w.N * k.nutrition + w.B * k.budget + w.C * k.cost + w.V * k.variety - w.O * k.overlap - w.P * k.pantry + w.D * k.deviation + w.A * k.anchor;
    expect(recomposed).toBeCloseTo(j1, 2);
  });
});
