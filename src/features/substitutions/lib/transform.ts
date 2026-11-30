/**
 * Recipe transformer: make a recipe vegan / vegetarian / egg-free / dairy-free / gluten-free / nut-free / lower-calorie
 * by swapping the offending ingredients, with a before/after diff.
 *
 * planTransform(recipe, goals, constraints, picks):
 *   1. parse every ingredient, resolve it to a graph node ("Chicken or tofu" is split into alternatives)
 *   2. classify against ALL hard goals + the user's own constraints (node tags -> catalogue flags -> name checks);
 *      a row with a compliant alternative just picks it; unknown + unclassifiable rows are reported as `unverified`
 *   3. per offender: safe, ranked candidates (1 hop, retry with 2 hops), keep the top K = 3; none -> `unresolved`
 *      (never a guess)
 *   4. HARD goals (every offender must change): exhaustive search over the K^n combinations of the first n <= 6
 *      offenders (<= 729 evaluations, the rest take their top-1) maximising the set objective
 *        J = sum(s_i) - 0.06*|distinct subs| - 0.08*max(0, sum(flavour) - 4) - 0.15*min(1, max(0, cost%))
 *      (reusing one substitute for several rows shortens the shopping list)
 *   5. LOWER-CALORIE: multiple-choice knapsack DP (per row: keep or pick one of K options, weight = 1 + flavour impact,
 *      value = kcal saved, capacity 6) in O(n*(K+1)*B), then pruned to the minimum-disruption set that still meets the target
 *   6. user picks (swap basket / per-row alternatives) override the choice after the same safety check
 *   7. verify the result against every hard goal again, compute nutrition / cost / allergen deltas via enrichRecipe,
 *      rewrite the steps
 */
import {
  checkDiet,
  detectAllergens,
  enrichRecipe,
  parseRecipeIngredient,
  roundNutrients,
  type FoodItem,
  type Nutrients,
  type ParsedIngredient,
} from '@/lib/food';
import { GOALS, goalConstraints } from '../data/goals';
import type {
  Candidate,
  CommunityIndex,
  GoalId,
  NodeSpec,
  PantryIndex,
  ProfileSlice,
  RankDeps,
  Snap,
  SwapAlternative,
  TransformResultDTO,
  TransformSwap,
} from '../types';
import { inferContext } from './context';
import { defaultDeps, rankContextFor, rankSafe } from './engine';
import { resolveIngredient, type RowResolution } from './graph';
import { type ScoredCandidate } from './ranking';
import { ingredientLine, ratioLabel, scaleSubstituteQuantity } from './quantity';
import { rewriteSteps, type StepSwap } from './rewriteSteps';
import { buildConstraints, evaluateSafety, type Constraints } from './safety';
import { findCandidates } from './search';
import { capitalize } from './text';

export class TransformError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = 'TransformError';
  }
}

export const TOP_K = 3;
export const MAX_EXHAUSTIVE = 6;
export const FLAVOUR_BUDGET = 6;

export interface TransformRecipe {
  id: string;
  title: string;
  servings: number;
  category: string;
  ingredients: { name: string; quantity: string; foodId?: string }[];
  steps: { stepNumber: number; instruction: string }[];
}

export interface TransformInput {
  recipe: TransformRecipe;
  goals: GoalId[];
  picks: { index: number; substituteId: string }[];
  /** lower-calorie target, percent of the recipe's calories (default 20) */
  calorieTargetPct?: number;
  /** the user's own constraints (profile + query overrides); goal constraints are added here */
  constraints: Constraints;
  healthGoal?: ProfileSlice['healthGoal'];
  pantry: PantryIndex | null;
  community: CommunityIndex | null;
}

export interface TransformPlan {
  dto: TransformResultDTO;
  newSteps: { stepNumber: number; instruction: string }[];
}

interface Row {
  index: number;
  name: string;
  quantity: string;
  foodId?: string;
  parsed: ParsedIngredient;
  resolution: RowResolution;
  node: NodeSpec | null;
  food: FoodItem | null;
  grams: number | null;
}

interface Decision {
  scored: ScoredCandidate | null;
  /** 'alternative' swaps keep the original quantity and just rename the row */
  altText?: string;
  reason: string;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

function snapOf(e: ReturnType<typeof enrichRecipe>): Snap {
  return {
    perServing: e.nutrition.perServing,
    cost: { total: e.estimatedCost.total, perServing: e.estimatedCost.perServing },
    allergens: e.allergens,
    dietTags: e.dietTags,
    coverage: e.nutrition.coverage,
  };
}

/** Does the parsed ingredient break `goal` according to the name-based @/lib/food checks? */
function libViolates(goal: GoalId, p: ParsedIngredient): boolean {
  try {
    switch (goal) {
      case 'vegan':
        return !checkDiet([p], 'vegan').compliant;
      case 'vegetarian':
        return !checkDiet([p], 'vegetarian').compliant;
      case 'dairy_free':
        return !checkDiet([p], 'dairy_free').compliant;
      case 'gluten_free':
        return !checkDiet([p], 'gluten_free').compliant;
      case 'egg_free':
        return detectAllergens([p]).allergens.includes('eggs');
      case 'nut_free': {
        const a = detectAllergens([p]).allergens;
        return a.includes('tree_nuts') || a.includes('peanuts');
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}

function nodeViolates(goals: GoalId[], node: NodeSpec): string | null {
  for (const g of goals) {
    const why = GOALS[g].violatesNode(node);
    if (why) return `${why} (${GOALS[g].label})`;
  }
  return null;
}

function rowViolates(goals: GoalId[], row: Row, node: NodeSpec | null, text: string): string | null {
  if (node) {
    const w = nodeViolates(goals, node);
    if (w) return w;
  }
  const parsed = text === row.name ? row.parsed : parseRecipeIngredient(text, row.quantity);
  for (const g of goals) if (libViolates(g, parsed)) return `flagged by the ${GOALS[g].label} check`;
  return null;
}

function mergeConstraints(a: Constraints, extra: { allergens: string[]; diets: string[] }): Constraints {
  const out = buildConstraints(
    { allergens: [...a.allergens], diets: a.diets, intolerances: a.intolerances },
    { allergens: extra.allergens as never[], diets: extra.diets as never[] }
  );
  out.dislikedIds = new Set(a.dislikedIds);
  out.dislikedWords = [...a.dislikedWords];
  return out;
}

/** Joint objective of the exhaustive search (see header). */
export function setObjective(
  picks: { score: number; flavour: number; id: string; costAmount: number }[],
  totalCost: number
): number {
  let sum = 0;
  let flav = 0;
  let cost = 0;
  const ids = new Set<string>();
  for (const p of picks) {
    sum += p.score / 100;
    flav += p.flavour;
    cost += p.costAmount;
    ids.add(p.id);
  }
  const costPct = cost / Math.max(totalCost, 1);
  return sum - 0.06 * ids.size - 0.08 * Math.max(0, flav - 4) - 0.15 * Math.min(1, Math.max(0, costPct));
}

/** Exhaustive search over the cartesian product of the option lists; returns the best index per row and the evaluation count. */
export function exhaustiveSearch(
  options: ScoredCandidate[][],
  totalCost: number
): { choice: number[]; evaluated: number; value: number } {
  const n = options.length;
  const choice = new Array<number>(n).fill(0);
  let best = { choice: [...choice], value: -Infinity };
  let evaluated = 0;
  const cur = new Array<number>(n).fill(0);
  const rec = (i: number) => {
    if (i === n) {
      evaluated += 1;
      const v = setObjective(
        cur.map((k, r) => {
          const o = options[r][k];
          return { score: o.score, flavour: o.cand.flavour, id: o.cand.node.id, costAmount: o.costDelta?.amount ?? 0 };
        }),
        totalCost
      );
      if (v > best.value + 1e-12) best = { choice: [...cur], value: v };
      return;
    }
    for (let k = 0; k < options[i].length; k++) {
      cur[i] = k;
      rec(i + 1);
    }
  };
  if (n > 0) rec(0);
  return { choice: n > 0 ? best.choice : [], evaluated, value: n > 0 ? best.value : 0 };
}

/** Multiple-choice knapsack: rows choose "keep" or one option (weight, value); returns chosen option index per row (-1 = keep). */
export function multipleChoiceKnapsack(
  rows: { weight: number; value: number }[][],
  capacity: number
): { choice: number[]; value: number } {
  const n = rows.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(capacity + 1).fill(0));
  const pick: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(capacity + 1).fill(-1));
  for (let r = 1; r <= n; r++) {
    for (let b = 0; b <= capacity; b++) {
      dp[r][b] = dp[r - 1][b];
      pick[r][b] = -1;
      rows[r - 1].forEach((opt, k) => {
        if (opt.weight <= b && dp[r - 1][b - opt.weight] + opt.value > dp[r][b] + 1e-9) {
          dp[r][b] = dp[r - 1][b - opt.weight] + opt.value;
          pick[r][b] = k;
        }
      });
    }
  }
  const choice = new Array<number>(n).fill(-1);
  let b = capacity;
  for (let r = n; r >= 1; r--) {
    const k = pick[r][b];
    choice[r - 1] = k;
    if (k >= 0) b -= rows[r - 1][k].weight;
  }
  return { choice, value: dp[n][capacity] };
}

function stepNames(row: Row): string[] {
  const names = [row.name];
  if (row.node) names.push(row.node.name);
  return names;
}

export function planTransform(input: TransformInput, deps: RankDeps = defaultDeps()): TransformPlan {
  const started = Date.now();
  const { recipe } = input;
  const goals = [...new Set(input.goals)];
  const hardGoals = goals.filter((g) => GOALS[g].objective === 'hard');
  const wantsCalories = goals.includes('lower_calorie');
  const goalC = goalConstraints(hardGoals);
  const full = mergeConstraints(input.constraints, goalC);
  const pct = Math.min(40, Math.max(5, input.calorieTargetPct ?? 20));
  const notes: string[] = [];

  const baseIngredients = recipe.ingredients.map((i) => ({ name: i.name, quantity: i.quantity }));
  const beforeE = enrichRecipe({ ingredients: baseIngredients, servings: recipe.servings });
  const before = snapOf(beforeE);

  // 1. rows
  const rows: Row[] = recipe.ingredients.map((ing, index) => {
    const parsed = parseRecipeIngredient(ing.name, ing.quantity);
    const resolution = resolveIngredient(ing.name, ing.foodId);
    const node = resolution.nodes[0] ?? null;
    const food = parsed.food ?? (node ? (deps.nutri ?? deps.food)(node) : null);
    return { index, name: ing.name, quantity: ing.quantity, foodId: ing.foodId, parsed, resolution, node, food, grams: parsed.grams };
  });
  const rowContext = (row: Row) => inferContext({ category: recipe.category, steps: recipe.steps, ingredients: recipe.ingredients, ingredientName: row.name }).context;

  const decisions = new Map<number, Decision>();
  const options = new Map<number, ScoredCandidate[]>();
  const unresolved: TransformResultDTO['unresolved'] = [];
  const unverified: string[] = [];

  const optionsFor = (row: Row, maxHops: 1 | 2): ScoredCandidate[] => {
    if (!row.node) return [];
    const cands = findCandidates(row.node.id, { maxHops }).filter((c) => !nodeViolates(hardGoals, c.node));
    const rc = rankContextFor(
      { context: rowContext(row), reason: 'diet', healthGoal: input.healthGoal, constraints: full, pantry: input.pantry, community: input.community, qty: row.quantity },
      row.node,
      row.food
    );
    return rankSafe(cands, rc, full, deps, row.grams, TOP_K).ranked;
  };

  // 2-3. hard goals
  let exhaustiveInfo = { evaluated: 0, value: 0 };
  const offenders: { row: Row; reason: string }[] = [];
  if (hardGoals.length > 0) {
    for (const row of rows) {
      const parts = row.resolution.parts;
      if (row.resolution.mode === 'or' && parts.length > 1) {
        const verdicts = parts.map((p) => ({ part: p, why: rowViolates(hardGoals, row, p.node, p.text) }));
        const first = verdicts[0];
        if (first.why) {
          const ok = verdicts.find((v) => !v.why);
          if (ok) {
            decisions.set(row.index, { scored: null, altText: ok.part.text, reason: 'alternative' });
            continue;
          }
          offenders.push({ row, reason: first.why });
          continue;
        }
        continue;
      }
      let why: string | null = null;
      for (const n of row.resolution.nodes.length ? row.resolution.nodes : [null]) {
        why = rowViolates(hardGoals, row, n, row.name);
        if (why) break;
      }
      if (why) offenders.push({ row, reason: why });
      else if (!row.node && !row.food) unverified.push(row.name);
    }

    // compound rows ("X and Y") cannot be swapped as one: report them
    const searchable: { row: Row; reason: string }[] = [];
    for (const o of offenders) {
      if (o.row.resolution.mode === 'and') {
        unresolved.push({ index: o.row.index, name: o.row.name, reason: `Compound ingredient (${o.reason}) - edit manually` });
      } else if (!o.row.node) {
        unresolved.push({ index: o.row.index, name: o.row.name, reason: `Not in the swap knowledge base (${o.reason}) - edit manually` });
      } else {
        searchable.push(o);
      }
    }

    const live: { row: Row; opts: ScoredCandidate[] }[] = [];
    for (const { row } of searchable) {
      let opts = optionsFor(row, 1);
      if (opts.length === 0) opts = optionsFor(row, 2);
      if (opts.length === 0) {
        unresolved.push({
          index: row.index,
          name: row.name,
          reason: `No safe substitute for ${hardGoals.map((g) => GOALS[g].label).join(' + ')} with your restrictions - edit manually`,
        });
      } else {
        options.set(row.index, opts);
        live.push({ row, opts });
      }
    }

    // 4. exhaustive selection over the heaviest offenders
    live.sort((a, b) => (b.row.grams ?? 0) - (a.row.grams ?? 0));
    const head = live.slice(0, MAX_EXHAUSTIVE);
    const tail = live.slice(MAX_EXHAUSTIVE);
    const ex = exhaustiveSearch(head.map((l) => l.opts), before.cost.total);
    head.forEach((l, i) => decisions.set(l.row.index, { scored: l.opts[ex.choice[i]], reason: `goal:${hardGoals.join('+')}` }));
    tail.forEach((l) => decisions.set(l.row.index, { scored: l.opts[0], reason: `goal:${hardGoals.join('+')}` }));
    exhaustiveInfo = { evaluated: ex.evaluated, value: ex.value };
  }

  // 5. lower calorie (knapsack)
  let knapsackInfo: { evaluated: number; value: number } | null = null;
  if (wantsCalories) {
    const kcalOf = (r: Row) => (r.food && r.grams ? (r.food.per100g.calories * r.grams) / 100 : 0);
    const totalKcal = rows.reduce((a, r) => a + kcalOf(r), 0);
    const target = (pct / 100) * totalKcal;
    // a row is worth lightening only if it carries a meaningful share of the calories (and at least 40 kcal)
    const eligible = rows.filter((r) => r.node && !decisions.has(r.index) && kcalOf(r) >= 40 && kcalOf(r) / (totalKcal || 1) >= 0.1);
    const lists: { row: Row; opts: { scored: ScoredCandidate; saved: number }[] }[] = [];
    for (const row of eligible) {
      const cands = findCandidates(row.node!.id, { maxHops: 1 }).filter((c) => !nodeViolates(hardGoals, c.node));
      const rc = rankContextFor(
        { context: rowContext(row), reason: 'healthier', healthGoal: 'lose', constraints: full, pantry: input.pantry, community: input.community, qty: row.quantity },
        row.node,
        row.food
      );
      const ranked = rankSafe(cands, rc, full, deps, row.grams, 12).ranked;
      const orig = kcalOf(row);
      const good = ranked
        .filter((s) => s.contextFit !== 'poor' && s.cand.flavour <= 2 && s.nutritionDelta?.calories !== undefined && (s.nutritionDelta.calories as number) <= -0.25 * orig)
        .map((s) => ({ scored: s, saved: -(s.nutritionDelta!.calories as number) }))
        .sort((a, b) => b.saved - a.saved)
        .slice(0, TOP_K);
      if (good.length) lists.push({ row, opts: good });
    }
    const dp = multipleChoiceKnapsack(
      lists.map((l) => l.opts.map((o) => ({ weight: 1 + o.scored.cand.flavour, value: o.saved }))),
      FLAVOUR_BUDGET
    );
    const chosen = lists
      .map((l, i) => ({ l, k: dp.choice[i] }))
      .filter((x) => x.k >= 0)
      .map((x) => ({ row: x.l.row, opt: x.l.opts[x.k], weight: 1 + x.l.opts[x.k].scored.cand.flavour }));
    let saved = chosen.reduce((a, c) => a + c.opt.saved, 0);
    // prune: drop the most disruptive swaps while the target is still met
    for (;;) {
      const removable = chosen
        .map((c, i) => ({ c, i }))
        .filter((x) => saved - x.c.opt.saved >= target)
        .sort((a, b) => b.c.weight - a.c.weight || a.c.opt.saved - b.c.opt.saved)[0];
      if (!removable) break;
      saved -= removable.c.opt.saved;
      chosen.splice(removable.i, 1);
    }
    for (const c of chosen) {
      decisions.set(c.row.index, { scored: c.opt.scored, reason: 'calorie' });
      options.set(c.row.index, lists.find((l) => l.row.index === c.row.index)!.opts.map((o) => o.scored));
    }
    knapsackInfo = { evaluated: lists.reduce((a, l) => a + l.opts.length, 0) * (FLAVOUR_BUDGET + 1), value: Math.round(saved) };
    if (totalKcal > 0) {
      if (chosen.length === 0) notes.push('No lighter swap fits this recipe without a big change in flavour.');
      else if (saved < target) notes.push(`Reached ${Math.round((saved / totalKcal) * 100)}% fewer calories (target ${pct}%).`);
    }
  }

  // 6. picks
  for (const pick of input.picks) {
    const row = rows[pick.index];
    if (!row) throw new TransformError(400, `Unknown ingredient index ${pick.index}`);
    if (!row.node) throw new TransformError(400, `No known substitutes for "${row.name}"`);
    const cand = findCandidates(row.node.id, { maxHops: 2 }).find((c) => c.node.id === pick.substituteId);
    if (!cand) throw new TransformError(400, `"${pick.substituteId}" is not a known substitute for ${row.name}`);
    const verdict = evaluateSafety(cand.node, full, { food: deps.food });
    const goalWhy = nodeViolates(hardGoals, cand.node);
    if (!verdict.safe || goalWhy) throw new TransformError(400, `${cand.node.name} is not safe for your choices: ${verdict.reasons[0] ?? goalWhy}`);
    const rc = rankContextFor(
      { context: rowContext(row), reason: 'any', healthGoal: input.healthGoal, constraints: full, pantry: input.pantry, community: input.community, qty: row.quantity },
      row.node,
      row.food
    );
    const { ranked } = rankSafe([cand], rc, full, deps, row.grams, 1);
    decisions.set(row.index, { scored: ranked[0], reason: 'pick' });
    const u = unresolved.findIndex((x) => x.index === row.index);
    if (u >= 0) unresolved.splice(u, 1);
    if (!options.has(row.index)) options.set(row.index, optionsFor(row, 1));
  }

  // 7. assemble swaps + new ingredient list
  const newIngredients = baseIngredients.map((i) => ({ ...i }));
  const swaps: TransformSwap[] = [];
  const stepSwaps: StepSwap[] = [];
  const sortedIdx = [...decisions.keys()].sort((a, b) => a - b);
  for (const index of sortedIdx) {
    const row = rows[index];
    const d = decisions.get(index)!;
    if (d.altText !== undefined) {
      const name = capitalize(d.altText.trim());
      newIngredients[index] = { name, quantity: row.quantity };
      swaps.push({
        index,
        original: { name: row.name, quantity: row.quantity },
        substitute: { id: `alt:${index}`, name, qty: row.quantity, display: `${row.quantity} ${name}`.trim() },
        ratioLabel: '1 : 1',
        notes: 'The recipe already lists this alternative, so it is used as is.',
        flavourImpact: 0,
        textureImpact: 0,
        reason: 'alternative',
        alternatives: [],
      });
      stepSwaps.push({ names: [row.name], to: d.altText.trim().toLowerCase() });
      continue;
    }
    const sc = d.scored!;
    const cand: Candidate = sc.cand;
    const scaled = scaleSubstituteQuantity(row.quantity, cand, row.food);
    const line = ingredientLine(cand.node, scaled, cand);
    newIngredients[index] = line;
    const alternatives: SwapAlternative[] = (options.get(index) ?? [])
      .filter((o) => o.cand.node.id !== cand.node.id)
      .map((o) => ({ id: o.cand.node.id, name: o.cand.node.name, score: o.score }));
    swaps.push({
      index,
      original: { name: row.name, quantity: row.quantity },
      substitute: {
        id: cand.node.id,
        name: cand.node.name,
        qty: scaled.qty,
        display: scaled.usedPer ? scaled.qty : `${scaled.qty} ${cand.node.name}`.trim(),
        ...(cand.node.prep ? { prep: cand.node.prep } : {}),
      },
      ratioLabel: ratioLabel(cand),
      notes: cand.notes,
      flavourImpact: cand.flavour,
      textureImpact: cand.texture,
      reason: d.reason,
      alternatives,
    });
    const composite = cand.node.flags.includes('composite');
    stepSwaps.push({
      names: stepNames(row),
      to: (composite ? cand.node.name : (cand.node.listName ?? cand.node.name)).toLowerCase(),
      ...(cand.node.prep ? { prep: cand.node.prep, prepFactor: scaled.count ?? 1, label: cand.node.listName ?? cand.node.name } : {}),
    });
  }

  // verify: no swapped row may still break a hard goal; otherwise revert it and report it
  if (hardGoals.length > 0) {
    for (const s of [...swaps]) {
      if (s.reason === 'alternative') continue;
      const line = newIngredients[s.index];
      const node = decisions.get(s.index)?.scored?.cand.node ?? null;
      const why = rowViolates(hardGoals, rows[s.index], node, line.name) ?? (node ? nodeViolates(hardGoals, node) : null);
      if (why && s.reason !== 'pick') {
        newIngredients[s.index] = { name: rows[s.index].name, quantity: rows[s.index].quantity };
        swaps.splice(swaps.indexOf(s), 1);
        const at = stepSwaps.findIndex((x) => x.names[0] === rows[s.index].name);
        if (at >= 0) stepSwaps.splice(at, 1);
        unresolved.push({ index: s.index, name: rows[s.index].name, reason: 'The chosen substitute failed the final safety check - edit manually' });
      }
    }
  }

  // 8. after snapshot + deltas. Allergens / diet tags come from enrichRecipe on the new list; nutrients and cost are
  //    before + the per-swap deltas (they use the same catalogue, plus nutrition proxies for ingredients it lacks).
  const afterE = enrichRecipe({ ingredients: newIngredients, servings: recipe.servings });
  const perServing: Nutrients = { ...before.perServing };
  let costDeltaTotal = 0;
  const noNutrition: string[] = [];
  for (const s of swaps) {
    const sc = decisions.get(s.index)?.scored;
    if (!sc) continue;
    const nd = sc.nutritionDelta;
    if (nd) {
      (Object.keys(nd) as (keyof Nutrients)[]).forEach((k) => {
        perServing[k] = Math.max(0, perServing[k] + (nd[k] ?? 0) / Math.max(recipe.servings, 1));
      });
    } else noNutrition.push(s.substitute.name);
    costDeltaTotal += sc.costDelta?.amount ?? 0;
  }
  if (noNutrition.length > 0) notes.push(`Nutrition for ${noNutrition.slice(0, 3).join(', ')} is not included in the "after" values.`);
  const after: Snap = {
    perServing: roundNutrients(perServing, 1),
    cost: {
      total: Math.round((before.cost.total + costDeltaTotal) * 100) / 100,
      perServing: Math.round(((before.cost.total + costDeltaTotal) / Math.max(recipe.servings, 1)) * 100) / 100,
    },
    allergens: afterE.allergens,
    dietTags: afterE.dietTags,
    coverage: Math.min(afterE.nutrition.coverage, before.coverage),
  };
  const d = (k: keyof Snap['perServing']) => round1(after.perServing[k] - before.perServing[k]);

  const rewritten = rewriteSteps(recipe.steps, stepSwaps);

  let status: TransformResultDTO['status'];
  if (unresolved.length > 0) status = 'partial';
  else if (swaps.length === 0) status = 'unchanged';
  else status = 'complete';
  if (status === 'unchanged' && goals.length > 0) {
    notes.push(
      hardGoals.length > 0
        ? `Nothing to change: this recipe already looks ${hardGoals.map((g) => GOALS[g].label.toLowerCase()).join(' and ')}.`
        : 'Nothing to lighten: no ingredient has a clearly lighter swap that keeps the flavour.'
    );
  }
  if (unverified.length > 0) notes.push(`${unverified.length} ingredient(s) are not in the food database, so they could not be checked: ${unverified.slice(0, 4).join(', ')}.`);

  const algorithm: TransformResultDTO['objective']['algorithm'] = knapsackInfo ? 'mc-knapsack' : exhaustiveInfo.evaluated > 0 ? 'exhaustive-topk' : 'none';
  const dto: TransformResultDTO = {
    recipe: { id: recipe.id, title: recipe.title, servings: recipe.servings, category: recipe.category },
    goals,
    status,
    swaps,
    unresolved: unresolved.sort((a, b) => a.index - b.index),
    unverified,
    before,
    after,
    delta: {
      calories: d('calories'),
      protein: d('protein'),
      carbs: d('carbs'),
      fat: d('fat'),
      fiber: d('fiber'),
      sugar: d('sugar'),
      sodium: d('sodium'),
      saturatedFat: d('saturatedFat'),
      costPerServing: round1(after.cost.perServing - before.cost.perServing),
      costPct: Math.round(((after.cost.total - before.cost.total) / Math.max(before.cost.total, 1)) * 100),
    },
    newIngredients,
    steps: { rewritten: rewritten.rewritten, added: rewritten.added },
    objective: {
      algorithm,
      evaluated: exhaustiveInfo.evaluated + (knapsackInfo?.evaluated ?? 0),
      value: Math.round((knapsackInfo ? knapsackInfo.value : exhaustiveInfo.value) * 100) / 100,
    },
    notes,
    meta: { engine: 'rules', ms: Date.now() - started },
  };
  return { dto, newSteps: rewritten.steps };
}
