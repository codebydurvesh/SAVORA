/**
 * The pure substitution engine: resolve -> search -> safety filter -> rank -> DTO.
 * No database, no network, no AI: everything it needs is passed in (profile slice, pantry index, community votes),
 * which keeps it unit-testable and lets the batch endpoint reuse one set of loaded data for many ingredients.
 */
import { parseQuantityDetail, toGrams, type FoodItem } from '@/lib/food';
import type {
  Candidate,
  CommunityIndex,
  Context,
  ExcludedDTO,
  NodeSpec,
  PantryIndex,
  ProfileSlice,
  RankDeps,
  ReasonId,
  SubstituteDTO,
} from '../types';
import { foodOf, nutriFoodOf, resolveIngredient } from './graph';
import { rankCandidates, toDTO, type RankContext, type ScoredCandidate } from './ranking';
import { evaluateSafety, type Constraints, type SafetyDeps } from './safety';
import { findCandidates } from './search';

export const defaultDeps = (): RankDeps => ({ food: foodOf, nutri: nutriFoodOf, now: new Date() });

export interface EngineInput {
  /** ingredient text ("butter", "2 cups chopped onions") */
  text: string;
  foodId?: string;
  /** original quantity text, e.g. "1 cup" */
  qty?: string;
  context: Context;
  reason: ReasonId;
  limit: number;
  maxHops: 1 | 2;
  constraints: Constraints;
  healthGoal?: ProfileSlice['healthGoal'];
  pantry: PantryIndex | null;
  community: CommunityIndex | null;
  /** grams of the original ingredient when known from the recipe (overrides `qty`) */
  originalGrams?: number | null;
}

export interface EngineResult {
  resolved: NodeSpec | null;
  substitutes: SubstituteDTO[];
  excluded: ExcludedDTO[];
  /** share (0..1) of the returned substitutes that have a catalogue entry */
  foodCoverage: number;
  /** total candidates found before filtering */
  found: number;
}

/** Grams of the original ingredient from a quantity string (null when unknown). */
export function gramsOf(qty: string | undefined, food: FoodItem | null): number | null {
  if (!qty) return null;
  try {
    const d = parseQuantityDetail(qty);
    if (d.amount === null) return null;
    return toGrams(d.amount, d.unit, food ?? undefined);
  } catch {
    return null;
  }
}

export function rankContextFor(input: Pick<EngineInput, 'context' | 'reason' | 'healthGoal' | 'constraints' | 'pantry' | 'community' | 'qty'>, srcNode: NodeSpec | null, srcFood: FoodItem | null): RankContext {
  return {
    context: input.context,
    reason: input.reason,
    healthGoal: input.healthGoal ?? 'maintain',
    diets: input.constraints.diets,
    srcNode,
    srcFood,
    origQty: input.qty,
    pantry: input.pantry,
    community: input.community,
  };
}

/** Filter by safety, rank the safe ones, keep `limit`. Used by graph, AI and transform paths. */
export function rankSafe(
  cands: Candidate[],
  rc: RankContext,
  constraints: Constraints,
  deps: RankDeps,
  needGrams: number | null,
  limit: number,
  safetyDeps: SafetyDeps = {}
): { ranked: ScoredCandidate[]; excluded: ExcludedDTO[] } {
  const safe: Candidate[] = [];
  const safetyOf = new Map<string, ReturnType<typeof evaluateSafety>>();
  const excluded: ExcludedDTO[] = [];
  for (const c of cands) {
    const res = evaluateSafety(c.node, constraints, { food: deps.food, ...safetyDeps });
    if (res.safe) {
      safe.push(c);
      safetyOf.set(c.node.id, res);
    } else {
      excluded.push({ name: c.node.name, reason: res.reasons[0] });
    }
  }
  const ranked = rankCandidates(safe, rc, deps, needGrams);
  for (const r of ranked) r.safety = safetyOf.get(r.cand.node.id);
  return { ranked: ranked.slice(0, limit), excluded };
}

export function runSubstitution(input: EngineInput, deps: RankDeps = defaultDeps()): EngineResult {
  const resolution = resolveIngredient(input.text, input.foodId);
  const srcNode = resolution.nodes[0] ?? null;
  if (!srcNode) return { resolved: null, substitutes: [], excluded: [], foodCoverage: 0, found: 0 };

  const srcFood = (deps.nutri ?? deps.food)(srcNode);
  const needGrams = input.originalGrams ?? gramsOf(input.qty, srcFood);
  const cands = findCandidates(srcNode.id, { maxHops: input.maxHops });
  const rc = rankContextFor(input, srcNode, srcFood);
  const { ranked, excluded } = rankSafe(cands, rc, input.constraints, deps, needGrams, input.limit);

  const substitutes = ranked.map((r) => toDTO(r, rc));
  const withFood = substitutes.filter((s) => s.nutritionDelta !== null || s.costDelta !== null).length;
  return {
    resolved: srcNode,
    substitutes,
    excluded,
    foodCoverage: substitutes.length ? Math.round((withFood / substitutes.length) * 100) / 100 : 0,
    found: cands.length,
  };
}
