/**
 * Context-aware ranking of substitution candidates.
 *
 *   G  = min(1, Q * Mc * personal)       graph quality x community multiplier
 *   C  = 1.0 ideal | 0.8 adjacent (cooking <-> frying) | 0.4 poor              cooking-context fit of the path
 *   P  = 0 not owned | 0.55 + 0.35*min(1, have/need) [0.8 if unknown] + 0.10*(expires <= 3 days)   (omitted when anonymous)
 *   K  = 1 / (1 + exp(1.6 * d)),  d = clamp((costSub - costOrig) / max(costOrig, 0.5), -1, 3)       (0.5 when unknown)
 *   N  = 0.5 + 0.5 * tanh(2.5 * S),  S = sum_k w_k * delta_k / DAILY_VALUE_k    over the EQUIVALENT amounts
 *   score = 100 * sum(w_x * x)   weights per reason (below); if P is omitted the others are renormalised
 *
 * Community (Bayesian smoothing, bounded +-15%):  B = (up + A*p) / (up + down + A), A = 5, p = edge confidence,
 *   Mc = 0.85 + 0.30*B (direct edges only);  own vote +1 -> x1.08, -1 -> x0.70.
 * Deterministic order: score desc, hops asc, confidence desc, name asc.
 * Everything that touches the food catalogue is injected (`RankDeps`) so tests never depend on catalogue contents.
 */
import {
  DAILY_VALUES,
  parseQuantityDetail,
  toGrams,
  scaleNutrients,
  type DietId,
  type FoodItem,
  type Nutrients,
} from '@/lib/food';
import { ROLE_SCIENCE, flavourWord, textureWord } from '../data/roles';
import type {
  Candidate,
  CommunityIndex,
  Context,
  ContextFit,
  NodeSpec,
  PantryHit,
  PantryIndex,
  ProfileSlice,
  RankDeps,
  ReasonId,
  SubstituteDTO,
} from '../types';
import { getNode } from './graph';
import { ratioLabel, scaleSubstituteQuantity } from './quantity';
import { dietsOfNode, type SafetyResult } from './safety';

export const COMMUNITY_ALPHA = 5;

type Weights = { G: number; C: number; P: number; K: number; N: number };

export const REASON_WEIGHTS: Record<ReasonId, Weights> = {
  any: { G: 0.38, C: 0.14, P: 0.2, K: 0.12, N: 0.16 },
  allergy: { G: 0.52, C: 0.2, P: 0.1, K: 0.08, N: 0.1 },
  diet: { G: 0.52, C: 0.2, P: 0.1, K: 0.08, N: 0.1 },
  unavailable: { G: 0.28, C: 0.12, P: 0.42, K: 0.08, N: 0.1 },
  healthier: { G: 0.28, C: 0.1, P: 0.1, K: 0.07, N: 0.45 },
  cheaper: { G: 0.28, C: 0.1, P: 0.1, K: 0.42, N: 0.1 },
};

type NutriWeights = Partial<Record<keyof Nutrients, number>>;

const MAINTAIN: NutriWeights = { saturatedFat: -0.6, sugar: -0.5, sodium: -0.3, fiber: 0.6, protein: 0.3, calories: -0.2 };
export const NUTRITION_WEIGHTS: Record<ProfileSlice['healthGoal'], NutriWeights> = {
  maintain: MAINTAIN,
  lose: { calories: -1, fiber: 0.5, sugar: -0.5, saturatedFat: -0.5, protein: 0.3 },
  gain: { calories: 0.6, protein: 0.5, fat: 0.1 },
  muscle: { protein: 1, calories: 0.2, saturatedFat: -0.3 },
};

export interface RankContext {
  context: Context;
  reason: ReasonId;
  healthGoal: ProfileSlice['healthGoal'];
  /** active diet constraints (keto / low_carb / high_protein bias the nutrition term) */
  diets: DietId[];
  srcNode: NodeSpec | null;
  srcFood: FoodItem | null;
  /** original quantity text, e.g. "1 cup" (enables scaled quantities and equivalent-amount deltas) */
  origQty?: string;
  pantry: PantryIndex | null;
  community: CommunityIndex | null;
}

export interface ScoredCandidate {
  cand: Candidate;
  score: number;
  contextFit: ContextFit;
  pantry?: PantryHit;
  nutritionDelta: Partial<Nutrients> | null;
  costDelta: { amount: number; pct: number } | null;
  breakdown: SubstituteDTO['breakdown'];
  community?: SubstituteDTO['community'];
  safety?: SafetyResult;
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function contextFit(contexts: Context[], ctx: Context): ContextFit {
  if (contexts.includes(ctx)) return 'ideal';
  if ((ctx === 'cooking' && contexts.includes('frying')) || (ctx === 'frying' && contexts.includes('cooking'))) return 'adjacent';
  return 'poor';
}
const CONTEXT_FACTOR: Record<ContextFit, number> = { ideal: 1, adjacent: 0.8, poor: 0.4 };

/** Bayesian-smoothed community rating in [0,1]. */
export function bayes(up: number, down: number, prior: number, alpha = COMMUNITY_ALPHA): number {
  return (up + alpha * prior) / (up + down + alpha);
}

export function communityMultiplier(up: number, down: number, prior: number, mine: 1 | -1 | null): number {
  const base = 0.85 + 0.3 * bayes(up, down, prior);
  return base * (mine === 1 ? 1.08 : mine === -1 ? 0.7 : 1);
}

function grams(foodFn: (n: NodeSpec) => FoodItem | null, node: NodeSpec, rc: RankContext, c: Candidate, needGrams: number): number {
  // equivalent amount of the substitute: same-unit volume swaps respect the substitute's own density
  if (!c.per && rc.origQty) {
    try {
      const d = parseQuantityDetail(rc.origQty);
      const subFood = foodFn(node);
      if (d.amount !== null && d.unit && subFood) {
        const g = toGrams(d.amount * c.ratio, d.unit, subFood);
        if (g !== null && g > 0) return g;
      }
    } catch {
      /* fall through */
    }
  }
  return needGrams * c.ratio;
}

/** Score one candidate. Pure given `rc` and `deps`. */
export function scoreCandidate(c: Candidate, rc: RankContext, deps: RankDeps, needGrams: number | null): ScoredCandidate {
  const need = needGrams && needGrams > 0 ? needGrams : 100;
  const nutriFn = deps.nutri ?? deps.food;
  const subFood = nutriFn(c.node);
  const srcFood = rc.srcFood;
  const subGrams = grams(nutriFn, c.node, rc, c, need);

  // community
  let mc = 1;
  let community: SubstituteDTO['community'];
  if (rc.srcNode && c.hops === 1 && c.source === 'graph') {
    const entry = rc.community?.get(`${rc.srcNode.id}>${c.node.id}`);
    if (entry) {
      mc = communityMultiplier(entry.up, entry.down, c.directEdge?.confidence ?? 0.6, entry.mine);
      community = { up: entry.up, down: entry.down, mine: entry.mine };
    }
  }
  const G = clamp(c.q * mc, 0, 1);

  const fit = contextFit(c.contexts, rc.context);
  const C = CONTEXT_FACTOR[fit];

  // pantry
  let P: number | null = null;
  let pantry: PantryHit | undefined;
  if (rc.pantry) {
    const entry = rc.pantry.get(c.node.id);
    if (!entry) {
      P = 0;
      pantry = { have: false, enough: null };
    } else {
      const known = entry.grams !== null && subGrams > 0;
      const ratio = known ? Math.min(1, (entry.grams as number) / subGrams) : 0.8;
      const expiring = entry.expiresInDays !== null && entry.expiresInDays <= 3;
      P = clamp(0.55 + 0.35 * ratio + (expiring ? 0.1 : 0), 0, 1);
      pantry = {
        have: true,
        enough: known ? (entry.grams as number) >= subGrams * 0.95 : null,
        ...(entry.expiresInDays !== null ? { expiresInDays: entry.expiresInDays } : {}),
      };
    }
  }

  // cost
  let K = 0.5;
  let costDelta: ScoredCandidate['costDelta'] = null;
  if (srcFood && subFood) {
    const costOrig = (srcFood.pricePer100g * need) / 100;
    const costSub = (subFood.pricePer100g * subGrams) / 100;
    const d = clamp((costSub - costOrig) / Math.max(costOrig, 0.5), -1, 3);
    K = 1 / (1 + Math.exp(1.6 * d));
    costDelta = { amount: round(costSub - costOrig, 1), pct: Math.round(((costSub - costOrig) / Math.max(costOrig, 0.5)) * 100) };
  }

  // nutrition
  let N = 0.5;
  let nutritionDelta: ScoredCandidate['nutritionDelta'] = null;
  if (srcFood && subFood) {
    const a = scaleNutrients(srcFood.per100g, need / 100);
    const b = scaleNutrients(subFood.per100g, subGrams / 100);
    const delta: Partial<Nutrients> = {};
    (['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium', 'saturatedFat'] as const).forEach((k) => {
      delta[k] = round(b[k] - a[k], 1);
    });
    nutritionDelta = delta;
    const goalW = NUTRITION_WEIGHTS[rc.healthGoal] ?? MAINTAIN;
    const w: NutriWeights = {};
    const keys = new Set([...Object.keys(goalW), ...Object.keys(MAINTAIN)]) as Set<keyof Nutrients>;
    keys.forEach((k) => {
      w[k] = rc.reason === 'healthier' ? 0.5 * (goalW[k] ?? 0) + 0.5 * (MAINTAIN[k] ?? 0) : (goalW[k] ?? 0);
    });
    if (rc.diets.includes('keto') || rc.diets.includes('low_carb')) w.carbs = (w.carbs ?? 0) - 0.8;
    if (rc.diets.includes('high_protein')) w.protein = (w.protein ?? 0) + 0.4;
    let S = 0;
    (Object.keys(w) as (keyof Nutrients)[]).forEach((k) => {
      const dv = DAILY_VALUES[k] || 1;
      S += (w[k] ?? 0) * ((b[k] - a[k]) / dv);
    });
    N = 0.5 + 0.5 * Math.tanh(2.5 * S);
  }

  // combine
  const W = REASON_WEIGHTS[rc.reason];
  let score: number;
  if (P === null) {
    const total = W.G + W.C + W.K + W.N;
    score = (W.G * G + W.C * C + W.K * K + W.N * N) / total;
  } else {
    score = W.G * G + W.C * C + W.P * P + W.K * K + W.N * N;
  }

  return {
    cand: c,
    score: Math.round(clamp(score, 0, 1) * 100),
    contextFit: fit,
    pantry,
    nutritionDelta,
    costDelta,
    community,
    breakdown: { graph: round(G), context: round(C), pantry: P === null ? null : round(P), cost: round(K), nutrition: round(N) },
  };
}

export function rankCandidates(cands: Candidate[], rc: RankContext, deps: RankDeps, needGrams: number | null): ScoredCandidate[] {
  return cands
    .map((c) => scoreCandidate(c, rc, deps, needGrams))
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.cand.hops - b.cand.hops ||
        b.cand.confidence - a.cand.confidence ||
        a.cand.node.name.localeCompare(b.cand.node.name)
    );
}

const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;

/** One sentence of food science + the expected impact. Rule-based, always available. */
export function buildWhy(src: NodeSpec | null, node: NodeSpec, cand: { flavour: number; texture: number }): string {
  const impact = `Expect ${flavourWord(cand.flavour)} flavour change and ${textureWord(cand.texture)} texture change.`;
  if (!src) return impact;
  const shared = src.roles.filter((r) => node.roles.includes(r));
  const lead = shared[0] ?? src.roles[0];
  if (!lead) return impact;
  const second = shared[1];
  const body = shared.length
    ? `Both work as ${withArticle(lead)}${second ? ` and ${withArticle(second)}` : ''} here: it ${ROLE_SCIENCE[lead]}.`
    : `${src.name} mainly acts as ${withArticle(lead)} (it ${ROLE_SCIENCE[lead]}); ${node.name} approximates that.`;
  return `${body} ${impact}`;
}

function pathNames(cand: Candidate, src: NodeSpec | null): string[] {
  return cand.path.map((id, i) => (i === 0 && src ? src.name : id === cand.node.id ? cand.node.name : (getNode(id)?.name ?? id)));
}

export function toDTO(sc: ScoredCandidate, rc: RankContext): SubstituteDTO {
  const { cand } = sc;
  const node = cand.node;
  const scaled = rc.origQty ? scaleSubstituteQuantity(rc.origQty, cand, rc.srcFood) : null;
  return {
    id: node.id,
    name: node.name,
    group: node.group,
    ratio: cand.ratio,
    ratioLabel: ratioLabel(cand),
    ...(scaled ? { scaledQty: scaled.qty } : {}),
    notes: cand.notes,
    why: buildWhy(rc.srcNode, node, cand),
    ...(node.prep ? { prep: node.prep } : {}),
    score: sc.score,
    confidence: cand.confidence,
    hops: cand.hops,
    path: pathNames(cand, rc.srcNode),
    contexts: cand.contexts,
    contextFit: sc.contextFit,
    flavourImpact: cand.flavour,
    textureImpact: cand.texture,
    tags: { diets: dietsOfNode(node), allergens: node.allergens },
    safety: { cautions: sc.safety?.cautions ?? [], unverified: sc.safety?.unverified ?? false },
    ...(sc.pantry ? { pantry: sc.pantry } : {}),
    nutritionDelta: sc.nutritionDelta,
    costDelta: sc.costDelta,
    breakdown: sc.breakdown,
    ...(sc.community ? { community: sc.community } : {}),
    source: cand.source,
  };
}
