/**
 * Glue between the pure pieces: PlannerRecipe[] + pantry batches + settings -> a ready-to-optimise Problem.
 * Shared by the service and the tests (so tests exercise the same path as production).
 */
import { PORTIONS, SLOT_ORDER, WEIGHTS, layoutFor, type PlannerDiet, type Slot, type Targets } from './config';
import { buildProblem, type Problem, type State } from './objective';
import { buildCandidates, compile, makeEligibility, type Compiled, type EligibilityCtx, type PantryBatch } from './pool';
import type { Constraints, PlanSettings, PlannerRecipe } from '../types';

export interface FixedMeal {
  day: number;
  slot: Slot;
  recipeId: string;
  portion: number;
}

export interface PrepareInput {
  /** eligible-or-not pool; filtering happens in buildCandidates */
  recipes: PlannerRecipe[];
  /** recipes of locked meals that may not be in `recipes` */
  extraRecipes?: PlannerRecipe[];
  batches?: PantryBatch[];
  diet: PlannerDiet;
  settings: Pick<PlanSettings, 'householdSize' | 'slots' | 'priority' | 'fastDays'> & { constraints: Constraints };
  targets: Targets;
  budget: number;
  skill?: string;
  fixed?: FixedMeal[];
  avoid?: { day: number; slot: Slot; recipeId: string }[];
  /** AI proposal: recipe id per (day, slot) */
  proposal?: { day: number; slot: Slot; recipeId: string }[];
  candidateK?: number;
}

export interface Prepared {
  pb: Problem;
  state: State;
  c: Compiled;
  ec: EligibilityCtx;
}

export function nearestPortionIndex(portion: number): number {
  let best = 2;
  let bd = Infinity;
  PORTIONS.forEach((p, i) => {
    const d = Math.abs(p - portion);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

export function prepareProblem(input: PrepareInput): Prepared {
  const { diet, settings, targets } = input;
  const seen = new Set<string>();
  const all: PlannerRecipe[] = [];
  for (const r of [...input.recipes, ...(input.extraRecipes ?? [])]) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      all.push(r);
    }
  }
  const c = compile(all, input.batches ?? []);

  const extra: Slot[][] = [[], [], [], [], [], [], []];
  for (const f of input.fixed ?? []) extra[f.day].push(f.slot);
  const layout = layoutFor(diet, settings.slots, settings.fastDays, targets.calories, extra);

  const slotKcal = {} as Record<Slot, number>;
  for (const s of SLOT_ORDER) {
    let sum = 0;
    let n = 0;
    for (let d = 0; d < 7; d++) {
      if (layout.dayShares[d][s] > 0) {
        sum += layout.dayShares[d][s] * targets.calories * layout.dayFactor[d];
        n++;
      }
    }
    slotKcal[s] = n ? sum / n : targets.calories * 0.25;
  }

  const ec = makeEligibility(diet, settings.constraints, input.skill);
  const mealBudget = input.budget / Math.max(1, layout.daySlots.reduce((s, d) => s + d.length, 0));
  const cand = buildCandidates(c, ec, { slotKcal, mealBudget, household: settings.householdSize, k: input.candidateK });

  const fixed = (input.fixed ?? [])
    .map((f) => ({ day: f.day, slot: SLOT_ORDER.indexOf(f.slot), rec: c.index.get(f.recipeId) ?? -1, por: nearestPortionIndex(f.portion) }))
    .filter((f) => f.rec >= 0);
  const avoid = (input.avoid ?? [])
    .map((a) => ({ day: a.day, slot: SLOT_ORDER.indexOf(a.slot), rec: c.index.get(a.recipeId) ?? -1 }))
    .filter((a) => a.rec >= 0);

  const { pb, state } = buildProblem({
    c,
    cand,
    layout,
    targets,
    household: settings.householdSize,
    budget: input.budget,
    w: WEIGHTS[settings.priority],
    fixed,
    avoid,
  });

  if (input.proposal?.length) {
    const anchor = new Int32Array(pb.S).fill(-1);
    for (const p of input.proposal) {
      const v = pb.varIndex[p.day * 4 + SLOT_ORDER.indexOf(p.slot)];
      const r = c.index.get(p.recipeId);
      if (v >= 0 && r !== undefined && pb.free[v] === 1) {
        anchor[v] = r;
        state.rec[v] = r;
      }
    }
    pb.anchor = anchor;
  }
  return { pb, state, c, ec };
}
