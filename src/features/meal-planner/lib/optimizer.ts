/**
 * Optimiser: seeded greedy construction (most-constrained slot first) -> multi-start simulated annealing ->
 * 1-opt polish -> budget repair. Pure and deterministic for a given seed (unless the safety deadline fires,
 * which is reported as `truncated`).
 *
 * Complexity (E = cost of one evaluation ~ meals x ingredient lines ~ 28 x 8):
 *   greedy  O(S * K * P * E)      SA  O(restarts * iterations * E)      polish  O(passes * S * K * 3 * E)
 * Memory O(recipes * lines + foods + pantry batches).
 */
import { PORTIONS, PORTION_ONE, WEIGHTS, mulberry32, type Weights } from './config';
import {
  OUT_LEN,
  breakdown,
  cloneState,
  copyInto,
  evaluate,
  makeScratch,
  type Problem,
  type Scratch,
  type State,
} from './objective';

export interface OptimizeOptions {
  seed: number;
  iterations: number;
  restarts: number;
  /** safety net only: the iteration count is the real budget */
  maxMs: number;
  /** fixed meals (and an optional AI proposal) already written into the state */
  initial: State;
  polishPasses?: number;
}

export interface OptimizeResult {
  state: State;
  J: number;
  gross: number;
  net: number;
  savings: number;
  initialJ: number;
  before: Record<string, number>;
  after: Record<string, number>;
  iterations: number;
  restarts: number;
  accepted: number;
  elapsedMs: number;
  truncated: boolean;
  trace: number[];
  t0: number;
  overBudget: boolean;
}

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const GREEDY_PORTIONS = [PORTION_ONE, PORTION_ONE - 1, PORTION_ONE + 1];

/** Greedy construction: fill every empty free variable, most constrained first, picking the best marginal J. */
export function construct(pb: Problem, st: State, sc: Scratch, rng: () => number, w: Weights = pb.w, k = 40): void {
  const todo = Array.from(pb.freeIdx).filter((v) => st.rec[v] < 0);
  const keyed = todo.map((v) => ({ v, n: pb.cand.bySlot[pb.varSlot[v]].length, j: rng() }));
  keyed.sort((a, b) => a.n - b.n || a.j - b.j);
  for (const { v } of keyed) {
    const list = pb.cand.bySlot[pb.varSlot[v]];
    let bestJ = Infinity;
    let bestR = -1;
    let bestP = PORTION_ONE;
    const lim = Math.min(list.length, k);
    for (let i = 0; i < lim; i++) {
      const r = list[i];
      if (r === pb.avoid[v]) continue;
      for (const p of GREEDY_PORTIONS) {
        st.rec[v] = r;
        st.por[v] = p;
        const j = evaluate(pb, st, sc, null, w) + rng() * 1e-6;
        if (j < bestJ) {
          bestJ = j;
          bestR = r;
          bestP = p;
        }
      }
    }
    if (bestR < 0 && list.length > 0) bestR = list[0]; // everything was avoided: take the best anyway
    st.rec[v] = bestR;
    st.por[v] = bestP;
  }
}

interface AnnealResult {
  best: State;
  bestJ: number;
  trace: number[];
  t0: number;
  iterations: number;
  accepted: number;
  truncated: boolean;
}

function anneal(pb: Problem, start: State, sc: Scratch, rng: () => number, iters: number, deadline: number): AnnealResult {
  const cur = cloneState(start);
  const best = cloneState(start);
  let curJ = evaluate(pb, cur, sc);
  let bestJ = curJ;
  const fv = pb.freeIdx;
  const nf = fv.length;
  const trace: number[] = [];
  if (nf === 0 || iters <= 0) return { best, bestJ, trace: [bestJ], t0: 0, iterations: 0, accepted: 0, truncated: false };

  // ---- calibrate T0 so ~80 % of uphill moves are accepted initially ----
  let sum = 0;
  let cnt = 0;
  for (let s = 0; s < 200; s++) {
    const v = fv[(rng() * nf) | 0];
    const list = pb.cand.bySlot[pb.varSlot[v]];
    if (list.length === 0) continue;
    const old = cur.rec[v];
    cur.rec[v] = list[(rng() * list.length) | 0];
    const d = evaluate(pb, cur, sc) - curJ;
    cur.rec[v] = old;
    if (d > 0) {
      sum += d;
      cnt++;
    }
  }
  const t0 = cnt > 0 ? sum / cnt / -Math.log(0.8) : 1e-3;
  const alpha = Math.pow(0.005, 1 / iters);
  let T = t0;
  const every = Math.max(1, Math.floor(iters / 60));
  let accepted = 0;
  let done = 0;
  let truncated = false;

  for (let it = 0; it < iters; it++) {
    if (it % 256 === 0 && nowMs() > deadline) {
      truncated = true;
      break;
    }
    done++;
    T *= alpha;
    const u = rng();
    let v1 = -1, r1 = 0, p1 = 0, v2 = -1, r2 = 0, p2 = 0;

    if (u < 0.45) {
      v1 = fv[(rng() * nf) | 0];
      const list = pb.cand.bySlot[pb.varSlot[v1]];
      if (list.length === 0) continue;
      const nr = list[(rng() * list.length) | 0];
      if (nr === cur.rec[v1] || nr === pb.avoid[v1]) continue;
      r1 = cur.rec[v1];
      p1 = cur.por[v1];
      cur.rec[v1] = nr;
    } else if (u < 0.65) {
      if (nf < 2) continue;
      v1 = fv[(rng() * nf) | 0];
      v2 = fv[(rng() * nf) | 0];
      if (v1 === v2) continue;
      const a = cur.rec[v1], b = cur.rec[v2];
      if (a === b || a < 0 || b < 0) continue;
      const s1 = pb.varSlot[v1], s2 = pb.varSlot[v2];
      if (pb.cand.aff[s2][a] <= 0 || pb.cand.aff[s1][b] <= 0 || b === pb.avoid[v1] || a === pb.avoid[v2]) continue;
      r1 = a; p1 = cur.por[v1]; r2 = b; p2 = cur.por[v2];
      cur.rec[v1] = b;
      cur.rec[v2] = a;
    } else if (u < 0.85) {
      v1 = fv[(rng() * nf) | 0];
      const np = cur.por[v1] + (rng() < 0.5 ? -1 : 1);
      if (np < 0 || np > 4) continue;
      r1 = cur.rec[v1];
      p1 = cur.por[v1];
      cur.por[v1] = np;
    } else {
      // copy the same slot's recipe from an adjacent day (encourages shared ingredients / batch cooking)
      v1 = fv[(rng() * nf) | 0];
      const day = pb.varDay[v1] + (rng() < 0.5 ? -1 : 1);
      if (day < 0 || day > 6) continue;
      const vn = pb.varIndex[day * 4 + pb.varSlot[v1]];
      if (vn < 0) continue;
      const nr = cur.rec[vn];
      if (nr < 0 || nr === cur.rec[v1] || pb.cand.aff[pb.varSlot[v1]][nr] <= 0 || nr === pb.avoid[v1]) continue;
      r1 = cur.rec[v1];
      p1 = cur.por[v1];
      cur.rec[v1] = nr;
    }

    const j = evaluate(pb, cur, sc);
    const dj = j - curJ;
    if (dj <= 0 || rng() < Math.exp(-dj / T)) {
      curJ = j;
      accepted++;
      if (j < bestJ - 1e-12) {
        bestJ = j;
        copyInto(best, cur);
      }
    } else {
      cur.rec[v1] = r1;
      cur.por[v1] = p1;
      if (v2 >= 0) {
        cur.rec[v2] = r2;
        cur.por[v2] = p2;
      }
    }
    if (it % every === 0) trace.push(bestJ);
  }
  trace.push(bestJ);
  return { best, bestJ, trace, t0, iterations: done, accepted, truncated };
}

/** 1-opt local search: apply the best strictly-improving single-variable change, repeat. Returns J. */
export function polish(pb: Problem, st: State, sc: Scratch, w: Weights = pb.w, passes = 3, k = 40): number {
  let cur = evaluate(pb, st, sc, null, w);
  for (let pass = 0; pass < passes; pass++) {
    let improved = false;
    for (const v of pb.freeIdx) {
      const list = pb.cand.bySlot[pb.varSlot[v]];
      const r0 = st.rec[v];
      const p0 = st.por[v];
      let bestJ = cur;
      let bestR = r0;
      let bestP = p0;
      const lim = Math.min(list.length, k);
      for (let i = -1; i < lim; i++) {
        const r = i < 0 ? r0 : list[i];
        if (r < 0 || (i >= 0 && (r === pb.avoid[v] || r === r0))) continue;
        const pLo = i < 0 ? 0 : Math.max(0, p0 - 1);
        const pHi = i < 0 ? 4 : Math.min(4, p0 + 1);
        for (let p = pLo; p <= pHi; p++) {
          if (r === r0 && p === p0) continue;
          st.rec[v] = r;
          st.por[v] = p;
          const j = evaluate(pb, st, sc, null, w);
          if (j < bestJ - 1e-9) {
            bestJ = j;
            bestR = r;
            bestP = p;
          }
        }
      }
      st.rec[v] = bestR;
      st.por[v] = bestP;
      if (bestJ < cur - 1e-9) {
        cur = bestJ;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return cur;
}

/** Budget repair: polish again with the budget weight amplified until net <= budget (or no more progress). */
export function repair(pb: Problem, st: State, sc: Scratch): void {
  const out = new Float64Array(OUT_LEN);
  for (const mult of [4, 16, 64]) {
    evaluate(pb, st, sc, out);
    if (out[9] <= pb.budget * 1.0005) return;
    polish(pb, st, sc, { ...pb.w, B: pb.w.B * mult }, 3);
  }
}

export function optimize(pb: Problem, opts: OptimizeOptions): OptimizeResult {
  const sc = makeScratch(pb.c);
  const started = nowMs();
  const deadline = started + opts.maxMs;
  let truncated = false;
  let iterations = 0;
  let accepted = 0;

  let best: AnnealResult | null = null;
  let bestGreedy: State | null = null;
  const restarts = Math.max(1, opts.restarts);

  for (let i = 0; i < restarts; i++) {
    const rng = mulberry32((opts.seed + 7919 * i) >>> 0);
    const st = cloneState(opts.initial);
    construct(pb, st, sc, rng);
    const greedy = cloneState(st);
    const res = anneal(pb, st, sc, rng, opts.iterations, deadline);
    iterations += res.iterations;
    accepted += res.accepted;
    if (res.truncated) truncated = true;
    if (!best || res.bestJ < best.bestJ) {
      best = res;
      bestGreedy = greedy;
    }
    if (truncated) break;
  }
  const final = best as AnnealResult;
  const state = cloneState(final.best);
  polish(pb, state, sc, pb.w, opts.polishPasses ?? 4);
  repair(pb, state, sc);

  const after = breakdown(pb, state, sc);
  const before = breakdown(pb, bestGreedy as State, sc);
  return {
    state,
    J: after.J,
    gross: after.gross,
    net: after.net,
    savings: after.savings,
    initialJ: before.J,
    before: before.comps,
    after: after.comps,
    iterations,
    restarts,
    accepted,
    elapsedMs: Math.round(nowMs() - started),
    truncated,
    trace: final.trace.map((x) => Math.round(x * 1e4) / 1e4),
    t0: final.t0,
    overBudget: after.net > pb.budget * 1.0005,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Alternatives for one slot
// ---------------------------------------------------------------------------------------------------------

export interface AltResult {
  rec: number;
  por: number;
  J: number;
  dGross: number;
  dNet: number;
  dKcal: number;
  dProtein: number;
}

/** Top-N replacements for variable `v` ranked by the exact J of the plan with the replacement in place. */
export function alternatives(pb: Problem, st: State, v: number, limit: number): AltResult[] {
  const sc = makeScratch(pb.c);
  const c = pb.c;
  const out = new Float64Array(OUT_LEN);
  const cur = evaluate(pb, st, sc, out);
  const baseNet = out[9];
  const baseGross = out[8];
  const r0 = st.rec[v];
  const p0 = st.por[v];
  const pf0 = r0 >= 0 ? PORTIONS[p0] : 1;
  const kcal0 = r0 >= 0 ? c.kcal[r0] * pf0 : 0;
  const prot0 = r0 >= 0 ? c.protein[r0] * pf0 : 0;
  const results: AltResult[] = [];
  for (const r of pb.cand.bySlot[pb.varSlot[v]]) {
    if (r === r0) continue;
    let best: AltResult | null = null;
    for (const p of GREEDY_PORTIONS) {
      st.rec[v] = r;
      st.por[v] = p;
      const J = evaluate(pb, st, sc, out);
      if (!best || J < best.J) {
        const pf = PORTIONS[p];
        best = { rec: r, por: p, J: J - cur, dGross: out[8] - baseGross, dNet: out[9] - baseNet, dKcal: c.kcal[r] * pf - kcal0, dProtein: c.protein[r] * pf - prot0 };
      }
    }
    if (best) results.push(best);
  }
  st.rec[v] = r0;
  st.por[v] = p0;
  return results.sort((a, b) => a.J - b.J || a.rec - b.rec).slice(0, limit);
}

// ---------------------------------------------------------------------------------------------------------
// Feasibility
// ---------------------------------------------------------------------------------------------------------

/**
 * lowerBound: LP-style relaxation - eat exactly the calorie target from the cheapest INR/kcal eligible recipe.
 * achievableMin: net cost of a greedy + polish plan under the `savings` preset with the budget term switched off.
 */
export function feasibility(pb: Problem, initial: State, seed: number): { lowerBound: number; achievableMin: number } {
  const c = pb.c;
  let minPerKcal = Infinity;
  for (const list of pb.cand.bySlot) for (const r of list) if (c.kcal[r] > 50) minPerKcal = Math.min(minPerKcal, c.gross[r] / c.kcal[r]);
  const kcalWeek = pb.targets.calories * pb.sumFactor;
  const lowerBound = Number.isFinite(minPerKcal) ? Math.round(minPerKcal * kcalWeek * pb.household) : 0;

  const sc = makeScratch(c);
  const w: Weights = { ...WEIGHTS.savings, B: 0 };
  const st = cloneState(initial);
  construct(pb, st, sc, mulberry32(seed ^ 0x9e3779b9), w, 30);
  polish(pb, st, sc, w, 2, 30);
  const out = new Float64Array(OUT_LEN);
  evaluate(pb, st, sc, out, w);
  return { lowerBound, achievableMin: Math.round(out[9]) };
}
