import { normalizeLine } from './normalize';
import type { EngineEnv, Requirement, SourceRef } from './types';
import { round2 } from './units';

/** servings to cook / recipe yield, clamped so a bad `servings: 0` can never explode or zero a list. */
export function scaleFactor(targetServings: number, yieldServings: number): number {
  const y = Number.isFinite(yieldServings) && yieldServings > 0 ? yieldServings : 1;
  const t = Number.isFinite(targetServings) && targetServings > 0 ? targetServings : y;
  return Math.min(100, Math.max(0.05, t / y));
}

export interface RecipeInput {
  id: string;
  title: string;
  servings: number;
  ingredients: { name: string; quantity: string; foodId?: string }[];
}

/**
 * All requirements of the given recipes, scaled to `servingsById` (total servings to cook per recipe; default =
 * the recipe's own yield). Not aggregated yet: see {@link aggregate}. O(total ingredient lines).
 */
export function collectRecipeRequirements(
  recipes: RecipeInput[],
  servingsById: Map<string, number>,
  env: EngineEnv
): { reqs: Requirement[]; unparsed: string[] } {
  const reqs: Requirement[] = [];
  const unparsed: string[] = [];
  for (const r of recipes) {
    const factor = scaleFactor(servingsById.get(r.id) ?? r.servings, r.servings);
    for (const line of r.ingredients ?? []) {
      const n = normalizeLine(line, env, factor, { recipe: r.id, title: r.title });
      reqs.push(...n.reqs);
      if (n.unparsed) unparsed.push(`${line.quantity} ${line.name}`.trim());
    }
  }
  return { reqs, unparsed };
}

function mergeSources(a: SourceRef[], b: SourceRef[]): SourceRef[] {
  const out = a.map((s) => ({ ...s }));
  for (const s of b) {
    const hit = out.find((x) => x.recipe === s.recipe && x.title === s.title);
    if (hit) hit.qty = round2(hit.qty + s.qty);
    else out.push({ ...s });
  }
  return out;
}

/** Merge requirements with the same key (hash map, O(N)). Quantified lines win over "to taste" lines. */
export function aggregate(reqs: Requirement[]): Requirement[] {
  const map = new Map<string, Requirement>();
  for (const r of reqs) {
    const cur = map.get(r.key);
    if (!cur) {
      map.set(r.key, { ...r, sources: r.sources.map((s) => ({ ...s })), prep: [...r.prep] });
      continue;
    }
    cur.gross = round2(cur.gross + r.gross);
    cur.sources = mergeSources(cur.sources, r.sources);
    cur.prep = [...new Set([...cur.prep, ...r.prep])];
    cur.optional = cur.optional && r.optional;
    cur.unquantified = cur.unquantified && r.unquantified;
    cur.estimated = cur.estimated || r.estimated;
  }
  return [...map.values()];
}
