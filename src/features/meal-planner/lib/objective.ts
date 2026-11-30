/**
 * The planning problem and its objective function J (minimised).
 *
 *   J = wN*N + wB*B + wC*C + wV*V - wO*O - wP*P + wD*D (+ wA*A)
 *
 * N nutrition deviation (day + week + micro caps + per-slot shape)  B net-cost overrun  C cost pressure
 * V variety  O ingredient overlap (bonus)  P pantry use, FEFO + expiry weighted (bonus)
 * D portion / slot-affinity deviation  A anchoring to an AI proposal.
 *
 * `evaluate` is the hot loop: integer food indices, typed arrays, ZERO allocation per call.
 */
import { PORTIONS, SLOT_ORDER, type Layout, type Targets, type Weights } from './config';
import type { Candidates, Compiled } from './pool';

const NK = 7; // kcal, protein, carbs, fat, fibre, sodium, sugar
const FIBRE_TARGET = 25;
const SODIUM_CAP = 2300;
const SUGAR_CAP = 70;

export interface Problem {
  c: Compiled;
  cand: Candidates;
  household: number;
  budget: number;
  targets: Targets;
  w: Weights;
  /** number of (day, slot) variables */
  S: number;
  varDay: Int8Array;
  varSlot: Int8Array;
  varShare: Float64Array;
  /** share x day target kcal for the variable */
  varKcal: Float64Array;
  /** variable index by day*4 + slot, or -1 */
  varIndex: Int32Array;
  /** 1 = the optimiser may change it; 0 = locked / fixed */
  free: Uint8Array;
  freeIdx: Int32Array;
  dayFactor: Float64Array;
  sumFactor: number;
  /** repeat allowance per recipe per week */
  cap: number;
  /** recipe to avoid at each variable (regenerate meal/day), -1 = none */
  avoid: Int32Array;
  /** AI proposal (recipe index per variable, -1 = none) for the anchoring term */
  anchor: Int32Array | null;
  layout: Layout;
}

export interface State {
  rec: Int32Array;
  por: Uint8Array;
}

export interface Scratch {
  dayN: Float64Array;
  dayShare: Float64Array;
  useCount: Int16Array;
  repCount: Int16Array;
  lastVar: Int32Array;
  ledger: Float64Array;
}

export const COMP_NAMES = ['nutrition', 'budget', 'cost', 'variety', 'overlap', 'pantry', 'deviation', 'anchor'] as const;
/** out layout: 8 raw components, then gross, net, savings */
export const OUT_LEN = 11;

export function makeScratch(c: Compiled): Scratch {
  return {
    dayN: new Float64Array(7 * NK),
    dayShare: new Float64Array(7),
    useCount: new Int16Array(Math.max(1, c.F)),
    repCount: new Int16Array(Math.max(1, c.R)),
    lastVar: new Int32Array(Math.max(1, c.R)),
    ledger: new Float64Array(Math.max(1, c.B)),
  };
}

export function newState(S: number): State {
  return { rec: new Int32Array(S).fill(-1), por: new Uint8Array(S).fill(2) };
}

export function cloneState(s: State): State {
  return { rec: Int32Array.from(s.rec), por: Uint8Array.from(s.por) };
}

export function copyInto(dst: State, src: State): void {
  dst.rec.set(src.rec);
  dst.por.set(src.por);
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
/** Deviation penalty: quadratic (punishes big misses) plus a linear part (keeps pulling small misses to zero). */
const dev = (e: number) => e * e + 0.5 * (e < 0 ? -e : e);

/**
 * Builds the variable table for a layout. `fixed` meals (locked / manual) are written into the returned state.
 */
export function buildProblem(opts: {
  c: Compiled;
  cand: Candidates;
  layout: Layout;
  targets: Targets;
  household: number;
  budget: number;
  w: Weights;
  fixed?: { day: number; slot: number; rec: number; por: number }[];
  avoid?: { day: number; slot: number; rec: number }[];
}): { pb: Problem; state: State } {
  const { c, cand, layout, targets } = opts;
  const varDay: number[] = [];
  const varSlot: number[] = [];
  const varShare: number[] = [];
  const varKcal: number[] = [];
  const varIndex = new Int32Array(7 * 4).fill(-1);
  for (let d = 0; d < 7; d++) {
    for (const slot of layout.daySlots[d]) {
      const si = SLOT_ORDER.indexOf(slot);
      varIndex[d * 4 + si] = varDay.length;
      varDay.push(d);
      varSlot.push(si);
      varShare.push(layout.dayShares[d][slot]);
      varKcal.push(layout.dayShares[d][slot] * targets.calories * layout.dayFactor[d]);
    }
  }
  const S = varDay.length;
  const free = new Uint8Array(S).fill(1);
  const state = newState(S);
  for (const f of opts.fixed ?? []) {
    const v = varIndex[f.day * 4 + f.slot];
    if (v < 0 || f.rec < 0) continue;
    free[v] = 0;
    state.rec[v] = f.rec;
    state.por[v] = f.por;
  }
  const avoid = new Int32Array(S).fill(-1);
  for (const a of opts.avoid ?? []) {
    const v = varIndex[a.day * 4 + a.slot];
    if (v >= 0) avoid[v] = a.rec;
  }
  const freeIdx = Int32Array.from([...Array(S).keys()].filter((v) => free[v] === 1));
  const dayFactor = Float64Array.from(layout.dayFactor);
  // repeat allowance: if a slot has fewer eligible recipes than days that use it, allow repeats
  let cap = 1;
  for (let si = 0; si < 4; si++) {
    let days = 0;
    for (let d = 0; d < 7; d++) if (varIndex[d * 4 + si] >= 0) days++;
    if (days > 0) cap = Math.max(cap, Math.ceil(days / Math.max(1, cand.eligibleCount[si])));
  }

  const pb: Problem = {
    c,
    cand,
    household: opts.household,
    budget: opts.budget,
    targets,
    w: opts.w,
    S,
    varDay: Int8Array.from(varDay),
    varSlot: Int8Array.from(varSlot),
    varShare: Float64Array.from(varShare),
    varKcal: Float64Array.from(varKcal),
    varIndex,
    free,
    freeIdx,
    dayFactor,
    sumFactor: dayFactor.reduce((a, b) => a + b, 0),
    cap,
    avoid,
    anchor: null,
    layout,
  };
  return { pb, state };
}

/**
 * J of a (possibly partial) plan. `out` (length OUT_LEN) receives the raw components when given.
 * Partial plans (rec = -1) pro-rate targets and budget by the share of the week that is filled.
 */
export function evaluate(pb: Problem, st: State, sc: Scratch, out: Float64Array | null = null, w: Weights = pb.w): number {
  const c = pb.c;
  const { dayN, dayShare, useCount, repCount, lastVar, ledger } = sc;
  dayN.fill(0);
  dayShare.fill(0);
  useCount.fill(0);
  repCount.fill(0);
  lastVar.fill(-1);
  if (c.B > 0) ledger.set(c.bGrams);

  const hh = pb.household;
  let gross = 0;
  let savings = 0;
  let filled = 0;
  let repPen = 0;
  let nearPen = 0;
  let cuisinePen = 0;
  let protPen = 0;
  let mains = 0;
  let portDev = 0;
  let affDev = 0;
  let slotErr = 0;
  let anchorDiff = 0;
  let distinct = 0;
  let uses = 0;
  let prevCuisine = -2;
  let prevProt = -2;
  let prevProtDay = -9;

  for (let v = 0; v < pb.S; v++) {
    const r = st.rec[v];
    if (r < 0) continue;
    const day = pb.varDay[v];
    const slot = pb.varSlot[v];
    const p = PORTIONS[st.por[v]];
    filled++;

    const b = day * NK;
    const kc = c.kcal[r] * p;
    dayN[b] += kc;
    dayN[b + 1] += c.protein[r] * p;
    dayN[b + 2] += c.carbs[r] * p;
    dayN[b + 3] += c.fat[r] * p;
    dayN[b + 4] += c.fiber[r] * p;
    dayN[b + 5] += c.sodium[r] * p;
    dayN[b + 6] += c.sugar[r] * p;
    dayShare[day] += pb.varShare[v];

    const tk = pb.varKcal[v];
    if (tk > 0) {
      const e = (kc - tk) / tk;
      slotErr += e * e > 1 ? 1 : e * e;
    }
    gross += c.gross[r] * p * hh;

    const l1 = c.lineStart[r + 1];
    for (let l = c.lineStart[r]; l < l1; l++) {
      const f = c.lineFood[l];
      if (c.lineStaple[l] === 0) {
        if (useCount[f]++ === 0) distinct++;
        uses++;
      }
      const be = c.bStart[f + 1];
      let bi = c.bStart[f];
      if (bi < be) {
        let need = c.lineGrams[l] * p * hh;
        for (; bi < be && need > 1e-9; bi++) {
          if (c.bExpiry[bi] < day) continue;
          const avail = ledger[bi];
          if (avail <= 0) continue;
          const take = avail < need ? avail : need;
          ledger[bi] = avail - take;
          need -= take;
          savings += take * c.linePrice[l];
        }
      }
    }

    if (++repCount[r] > pb.cap) repPen++;
    const lv = lastVar[r];
    if (lv >= 0 && day - pb.varDay[lv] <= 2) nearPen++;
    lastVar[r] = v;
    if (slot === 1 || slot === 3) {
      mains++;
      const cu = c.cuisine[r];
      if (cu >= 0 && cu === prevCuisine) cuisinePen++;
      prevCuisine = cu;
    }
    if (slot === 3) {
      const pf = c.proteinFood[r];
      if (pf >= 0 && pf === prevProt && day - prevProtDay <= 1) protPen++;
      prevProt = pf;
      prevProtDay = day;
    }
    portDev += Math.abs(p - 1);
    affDev += 1 - pb.cand.aff[slot][r];
    if (pb.anchor && pb.free[v] === 1 && pb.anchor[v] !== r) anchorDiff++;
  }

  if (filled === 0) {
    if (out) out.fill(0);
    return 0;
  }

  // ---- N: nutrition ----
  const T = pb.targets;
  let nDay = 0;
  let nMicro = 0;
  let nDays = 0;
  let wk0 = 0, wk1 = 0, wk2 = 0, wk3 = 0;
  let tw0 = 0, tw1 = 0, tw2 = 0, tw3 = 0;
  let fillFrac = 0;
  for (let d = 0; d < 7; d++) {
    const sh = dayShare[d];
    if (sh <= 0) continue;
    nDays++;
    const f = pb.dayFactor[d] * sh;
    fillFrac += f;
    const b = d * NK;
    const t0 = T.calories * f;
    const t1 = T.protein * f;
    const t2 = T.carbs * f;
    const t3 = T.fat * f;
    const e0 = clamp((dayN[b] - t0) / t0, -1, 1);
    let e1 = clamp((dayN[b + 1] - t1) / t1, -1, 1);
    e1 *= e1 > 0 ? 0.4 : 1.3;
    const e2 = clamp((dayN[b + 2] - t2) / t2, -1, 1);
    const e3 = clamp((dayN[b + 3] - t3) / t3, -1, 1);
    nDay += 0.35 * dev(e0) + 0.35 * dev(e1) + 0.15 * dev(e2) + 0.15 * dev(e3);
    const fib = Math.max(0, 1 - dayN[b + 4] / (FIBRE_TARGET * f));
    const sod = Math.max(0, dayN[b + 5] / (SODIUM_CAP * f) - 1);
    const sug = Math.max(0, dayN[b + 6] / (SUGAR_CAP * f) - 1);
    nMicro += 0.5 * fib * fib + 0.3 * Math.min(1, sod) ** 2 + 0.2 * Math.min(1, sug) ** 2;
    wk0 += dayN[b]; wk1 += dayN[b + 1]; wk2 += dayN[b + 2]; wk3 += dayN[b + 3];
    tw0 += t0; tw1 += t1; tw2 += t2; tw3 += t3;
  }
  const wE0 = clamp((wk0 - tw0) / tw0, -1, 1);
  let wE1 = clamp((wk1 - tw1) / tw1, -1, 1);
  wE1 *= wE1 > 0 ? 0.4 : 1.3;
  const wE2 = clamp((wk2 - tw2) / tw2, -1, 1);
  const wE3 = clamp((wk3 - tw3) / tw3, -1, 1);
  const nWeek = 0.35 * dev(wE0) + 0.35 * dev(wE1) + 0.15 * dev(wE2) + 0.15 * dev(wE3);
  const N = 0.55 * (nDay / nDays) + 0.15 * nWeek + 0.15 * (nMicro / nDays) + 0.15 * (slotErr / filled);

  // ---- B, C: budget (net of pantry) ----
  const net = gross - savings;
  const budgetEff = Math.max(1, pb.budget * (fillFrac / pb.sumFactor));
  const over = Math.max(0, (net - budgetEff) / budgetEff);
  const B = over + over * over;
  const C = net / budgetEff;

  // ---- V, O, P, D, A ----
  const V = repPen / filled + (1.5 * nearPen) / filled + (0.6 * cuisinePen) / Math.max(1, mains) + (0.5 * protPen) / 7;
  const O = uses > 0 ? 1 - distinct / uses : 0;
  let P = 0;
  if (c.urgencySum > 0) {
    for (let bi = 0; bi < c.B; bi++) P += (c.bUrgency[bi] * (c.bGrams[bi] - ledger[bi])) / c.bGrams[bi];
    P /= c.urgencySum;
  }
  const D = (0.5 * portDev) / filled + (0.5 * affDev) / filled;
  const nFree = pb.freeIdx.length;
  const A = pb.anchor && nFree > 0 ? anchorDiff / nFree : 0;

  if (out) {
    out[0] = N; out[1] = B; out[2] = C; out[3] = V; out[4] = O; out[5] = P; out[6] = D; out[7] = A;
    out[8] = gross; out[9] = net; out[10] = savings;
  }
  return w.N * N + w.B * B + w.C * C + w.V * V - w.O * O - w.P * P + w.D * D + w.A * A;
}

export interface Breakdown {
  J: number;
  comps: Record<string, number>;
  gross: number;
  net: number;
  savings: number;
}

/** Allocating wrapper around `evaluate` for the start / end of a run and for the UI. */
export function breakdown(pb: Problem, st: State, sc: Scratch, w: Weights = pb.w): Breakdown {
  const out = new Float64Array(OUT_LEN);
  const J = evaluate(pb, st, sc, out, w);
  const comps: Record<string, number> = {};
  COMP_NAMES.forEach((n, i) => (comps[n] = Math.round(out[i] * 10000) / 10000));
  return { J, comps, gross: out[8], net: out[9], savings: out[10] };
}
