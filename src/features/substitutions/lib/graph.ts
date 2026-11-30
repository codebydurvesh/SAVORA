/**
 * The substitution knowledge graph (singleton, built lazily once per server instance) + ingredient resolution.
 *
 * resolveIngredient("2 cups chopped Onions") pipeline (O(T^2) per phrase, T <= 8 tokens, O(1) map probes):
 *   1. exact alias hit on the normalised phrase, then on the phrase with noise words removed
 *   2. longest contiguous n-gram (n <= 4) from the right; a lone trailing word only if it is not a vague head noun
 *   3. enriched recipe `foodId` -> node (via the catalogue)
 *   4. `findFood(name)` (fuzzy: typos, aliases) -> node
 *   5. token-set Jaccard >= 0.6 against alias keys
 * "X or Y" / "X and Y" phrases are split first when the whole phrase is not itself an alias.
 */
import { findFood, type FoodItem } from '@/lib/food';
import { EDGES } from '../data/edges';
import { NODES } from '../data/nodes';
import type { EdgeSpec, NodeSpec } from '../types';
import { GENERIC_HEAD, keyOf, splitAlternatives, strippedKey, tokens } from './text';

export interface Graph {
  nodes: Map<string, NodeSpec>;
  out: Map<string, EdgeSpec[]>;
  edgeCount: number;
  /** normalised alias key -> node id */
  alias: Map<string, string>;
  /** alias keys claimed by more than one node (must be empty; checked by tests) */
  collisions: { key: string; ids: string[] }[];
}

let GRAPH: Graph | null = null;

function build(): Graph {
  const nodes = new Map<string, NodeSpec>();
  for (const n of NODES) nodes.set(n.id, n);
  const out = new Map<string, EdgeSpec[]>();
  for (const e of EDGES) {
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  const claims = new Map<string, Set<string>>();
  const alias = new Map<string, string>();
  // pass 1 claims ids + names, pass 2 aliases: the first claim wins, so ids and names beat aliases
  const claim = (raw: string, id: string) => {
    const key = keyOf(raw);
    if (!key) return;
    const set = claims.get(key) ?? new Set<string>();
    set.add(id);
    claims.set(key, set);
    if (!alias.has(key)) alias.set(key, id);
  };
  for (const n of NODES) {
    claim(n.id.replace(/-/g, ' '), n.id);
    claim(n.name, n.id);
  }
  for (const n of NODES) for (const a of n.aliases) claim(a, n.id);
  const collisions = [...claims.entries()].filter(([, ids]) => ids.size > 1).map(([key, ids]) => ({ key, ids: [...ids] }));
  return { nodes, out, edgeCount: EDGES.length, alias, collisions };
}

export function getGraph(): Graph {
  return (GRAPH ??= build());
}

export function getNode(id: string): NodeSpec | undefined {
  return getGraph().nodes.get(id);
}

export function outgoing(id: string): EdgeSpec[] {
  return getGraph().out.get(id) ?? [];
}

// ------------------------------------------------------------------------------------------------
// Catalogue link (lazy)
// ------------------------------------------------------------------------------------------------

const FOOD_MEMO = new Map<string, FoodItem | null>();

/** The catalogue entry of a node (null for composites / unknown foods). */
export function foodOf(node: NodeSpec): FoodItem | null {
  const memoKey = node.id;
  if (FOOD_MEMO.has(memoKey)) return FOOD_MEMO.get(memoKey) ?? null;
  let food: FoodItem | null = null;
  if (node.foodHint !== '') {
    try {
      food = findFood(node.foodHint ?? node.name);
    } catch {
      food = null;
    }
  }
  if (node.source !== 'ai') FOOD_MEMO.set(memoKey, food);
  return food;
}

const NUTRI_MEMO = new Map<string, FoodItem | null>();

/** Catalogue food for nutrition / cost deltas: the node's own food, else its `nutritionHint` proxy. Never used for safety. */
export function nutriFoodOf(node: NodeSpec): FoodItem | null {
  const own = foodOf(node);
  if (own || !node.nutritionHint) return own;
  if (NUTRI_MEMO.has(node.id)) return NUTRI_MEMO.get(node.id) ?? null;
  let food: FoodItem | null = null;
  try {
    food = findFood(node.nutritionHint);
  } catch {
    food = null;
  }
  if (node.source !== 'ai') NUTRI_MEMO.set(node.id, food);
  return food;
}

let FOOD_INDEX: Map<string, string> | null = null;

function foodIndex(): Map<string, string> {
  if (FOOD_INDEX) return FOOD_INDEX;
  const idx = new Map<string, string>();
  const exactNameOwner = new Set<string>();
  for (const node of getGraph().nodes.values()) {
    const food = foodOf(node);
    if (!food) continue;
    const exact = keyOf(food.name) === keyOf(node.name) || keyOf(food.id.replace(/_/g, ' ')) === keyOf(node.id.replace(/-/g, ' '));
    if (!idx.has(food.id) || (exact && !exactNameOwner.has(food.id))) {
      idx.set(food.id, node.id);
      if (exact) exactNameOwner.add(food.id);
    }
  }
  FOOD_INDEX = idx;
  return idx;
}

/** Fraction of graph nodes that resolve to a catalogue food (used by the reconcile test). */
export function catalogueCoverage(): { resolved: number; total: number; missing: string[] } {
  const all = [...getGraph().nodes.values()].filter((n) => n.foodHint !== '');
  const missing = all.filter((n) => !foodOf(n)).map((n) => n.id);
  return { resolved: all.length - missing.length, total: all.length, missing };
}

// ------------------------------------------------------------------------------------------------
// Resolution
// ------------------------------------------------------------------------------------------------

let KEY_TOKENS: { key: string; set: Set<string>; id: string }[] | null = null;

function keyTokens() {
  if (!KEY_TOKENS) {
    KEY_TOKENS = [...getGraph().alias.entries()].map(([key, id]) => ({ key, set: new Set(tokens(key)), id }));
  }
  return KEY_TOKENS;
}

function exact(key: string): NodeSpec | null {
  if (!key) return null;
  const id = getGraph().alias.get(key);
  return id ? (getNode(id) ?? null) : null;
}

/** Steps 1-2 only (pure alias lookups, no catalogue). */
function resolveByAlias(phrase: string): NodeSpec | null {
  const norm = keyOf(phrase);
  if (!norm) return null;
  const hit = exact(norm);
  if (hit) return hit;
  const stripped = strippedKey(norm);
  if (!stripped) return null;
  const hit2 = exact(stripped);
  if (hit2) return hit2;
  const toks = tokens(stripped);
  const T = toks.length;
  for (let len = Math.min(4, T - 1); len >= 2; len--) {
    for (let i = T - len; i >= 0; i--) {
      const h = exact(toks.slice(i, i + len).join(' '));
      if (h) return h;
    }
  }
  if (T > 1) {
    const last = toks[T - 1];
    if (!GENERIC_HEAD.has(last)) {
      const h = exact(last);
      if (h) return h;
    }
  }
  return null;
}

function resolveFull(phrase: string, foodId?: string): NodeSpec | null {
  const byAlias = resolveByAlias(phrase);
  if (byAlias) return byAlias;
  if (foodId) {
    const id = foodIndex().get(foodId);
    if (id) return getNode(id) ?? null;
  }
  const trimmed = phrase.trim();
  if (trimmed) {
    let food: FoodItem | null = null;
    try {
      food = findFood(trimmed);
    } catch {
      food = null;
    }
    if (food) {
      const id = foodIndex().get(food.id);
      if (id) return getNode(id) ?? null;
    }
  }
  // Jaccard on token sets (needs >= 2 shared tokens or a 1-token query fully contained)
  const q = new Set(tokens(strippedKey(keyOf(phrase))));
  if (q.size >= 2) {
    let best: { score: number; id: string } | null = null;
    for (const entry of keyTokens()) {
      if (entry.set.size < 2) continue;
      let shared = 0;
      for (const t of q) if (entry.set.has(t)) shared++;
      if (shared < 2) continue;
      const score = shared / (q.size + entry.set.size - shared);
      if (score >= 0.6 && (!best || score > best.score)) best = { score, id: entry.id };
    }
    if (best) return getNode(best.id) ?? null;
  }
  return null;
}

export interface RowResolution {
  /** distinct resolved nodes, in order of appearance */
  nodes: NodeSpec[];
  /** one entry per alternative / part ("Chicken or tofu" -> 2) */
  parts: { text: string; node: NodeSpec | null }[];
  mode: 'single' | 'or' | 'and';
}

/** Resolve free text ("Chicken or tofu", "2 cups chopped Onions") to graph node(s). Never throws. */
export function resolveIngredient(text: string, foodId?: string): RowResolution {
  const empty: RowResolution = { nodes: [], parts: [], mode: 'single' };
  if (typeof text !== 'string' || !text.trim() || text.length > 200) return empty;
  try {
    const whole = resolveByAlias(text);
    // a whole-phrase alias hit wins ("Peanut butter and jelly" is not split)
    const split = splitAlternatives(text);
    if (split.kind === 'none' || (whole && exact(keyOf(text)))) {
      const node = whole ?? resolveFull(text, foodId);
      return { nodes: node ? [node] : [], parts: [{ text: text.trim(), node }], mode: 'single' };
    }
    const parts = split.parts.map((p) => ({ text: p, node: resolveFull(p, undefined) }));
    const nodes: NodeSpec[] = [];
    for (const p of parts) if (p.node && !nodes.some((n) => n.id === p.node!.id)) nodes.push(p.node);
    if (nodes.length === 0) {
      const node = resolveFull(text, foodId);
      return { nodes: node ? [node] : [], parts: [{ text: text.trim(), node }], mode: 'single' };
    }
    return { nodes, parts, mode: split.kind };
  } catch {
    return empty;
  }
}

/** First resolved node (or null). */
export function resolveNode(text: string, foodId?: string): NodeSpec | null {
  return resolveIngredient(text, foodId).nodes[0] ?? null;
}

// ------------------------------------------------------------------------------------------------
// Autocomplete
// ------------------------------------------------------------------------------------------------

/** Autocomplete over node ids / names / aliases. exact 100 > prefix 80 > word-prefix 70 > substring 55. */
export function searchNodes(q: string, limit = 8): NodeSpec[] {
  const norm = keyOf(q);
  if (!norm) return [];
  const qToks = tokens(norm);
  const best = new Map<string, number>();
  for (const [key, id] of getGraph().alias) {
    let s = 0;
    if (key === norm) s = 100;
    else if (key.startsWith(norm)) s = 80 - Math.min(15, key.length - norm.length);
    else if (qToks.every((qt) => tokens(key).some((kt) => kt.startsWith(qt)))) s = 70 - Math.min(10, key.length - norm.length);
    else if (norm.length >= 3 && key.includes(norm)) s = 55;
    if (s > 0 && s > (best.get(id) ?? 0)) best.set(id, s);
  }
  return [...best.entries()]
    .sort((a, b) => b[1] - a[1] || (getNode(a[0])?.name.length ?? 0) - (getNode(b[0])?.name.length ?? 0))
    .slice(0, limit)
    .map(([id]) => getNode(id)!)
    .filter(Boolean);
}

export function hasSubstitutes(id: string): boolean {
  return outgoing(id).length > 0;
}

/** Test helper: drop memoised catalogue links (e.g. after mocking `@/lib/food`). */
export function resetGraphCaches(): void {
  FOOD_MEMO.clear();
  NUTRI_MEMO.clear();
  FOOD_INDEX = null;
  KEY_TOKENS = null;
}
