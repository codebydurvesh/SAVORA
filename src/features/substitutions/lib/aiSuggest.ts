/**
 * AI lookup for ingredients that are not (well) covered by the graph, plus the deterministic fallback.
 * SERVER-ONLY (imports @/lib/ai). Everything the model proposes is re-verified by the same safety layer and ranked by
 * the same ranker as graph candidates; AI confidence is capped at 0.6.
 */
import { z } from 'zod';
import { aiJSON, AiUnavailableError } from '@/lib/ai';
import { keepValid } from '@/lib/ai/json';
import { ALLERGEN_IDS, allergenIdFromWord, findFood, type AllergenId, type FoodCategory, type FoodItem } from '@/lib/food';
import type {
  Candidate,
  CommunityIndex,
  Context,
  ExcludedDTO,
  Group,
  NodeSpec,
  PantryIndex,
  ProfileSlice,
  RankDeps,
  ReasonId,
  SubstituteDTO,
} from '../types';
import { CONTEXTS } from '../types';
import { NODES } from '../data/nodes';
import { defaultDeps, gramsOf, rankContextFor, rankSafe } from './engine';
import { nutriFoodOf, resolveNode } from './graph';
import { suggestPrompt, SUGGEST_SYSTEM } from './prompts';
import { toDTO } from './ranking';
import type { Constraints } from './safety';
import { edgeQuality } from './search';
import { capitalize, keyOf, sanitizeLabel, slugify, tokens } from './text';

const allergenEnum = z.enum(ALLERGEN_IDS);
const contextEnum = z.enum(CONTEXTS);

const cut = (max: number) => (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, max) : v);
const numberish = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
/** "true" / "yes" strings count as booleans; anything else stays invalid (a safety flag is never guessed - the row is dropped). */
const flag = z.preprocess((v) => (v === 'true' || v === 'yes' ? true : v === 'false' || v === 'no' ? false : v), z.boolean());
/** 0-3 impact scale: "2", 2.4 and 5 are normalised; a missing value means a middling 2. */
const impact = z.preprocess((v) => {
  const n = numberish(v);
  return n === undefined ? 2 : Math.min(3, Math.max(0, Math.round(n)));
}, z.number().int().min(0).max(3));

/**
 * Real model output is messier than the contract: "1:1" or "1.5" quoted as strings, "pcs", allergen words such as "wheat" or
 * "dairy", an unknown context. Those are normalised instead of failing the whole reply; a substitute that is still unusable
 * (no name / ratio / declared flags) is dropped, and the reply fails (repair, then rules fallback) only if none survive.
 */
const suggestItem = z.object({
  name: z.preprocess(cut(80), z.string().min(2).max(80)),
  ratio: z.preprocess((v) => numberish(v) ?? v, z.number().min(0.1).max(5)),
  per: z.preprocess(cut(100), z.string().max(100).optional()).optional(),
  notes: z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, 200) : ''), z.string().max(200)),
  contexts: z.preprocess((v) => {
    const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,/|]+/) : [];
    const ok = [...new Set(raw.map((x) => String(x).toLowerCase().trim()).filter((x) => (CONTEXTS as readonly string[]).includes(x)))];
    return ok.length ? ok : [...CONTEXTS];
  }, z.array(contextEnum).min(1)),
  flavourImpact: impact,
  textureImpact: impact,
  allergens: z.preprocess(
    (v) => (Array.isArray(v) ? [...new Set(v.map(allergenIdFromWord).filter((a): a is AllergenId => a !== undefined))] : []),
    z.array(allergenEnum)
  ),
  vegan: flag,
  vegetarian: flag,
  glutenFree: flag,
  dairyFree: flag,
  nutFree: flag,
});

export const SuggestSchema = z.object({
  canonical: z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, 80) : ''), z.string().max(80)).default(''),
  substitutes: z.preprocess((v) => keepValid(v, suggestItem, 6), z.array(suggestItem).min(1).max(6)),
});
export type SuggestOutput = z.infer<typeof SuggestSchema>;

export interface AiSuggestInput {
  ingredient: string;
  context: Context;
  reason: ReasonId;
  qty?: string;
  constraints: Constraints;
  healthGoal?: ProfileSlice['healthGoal'];
  pantry: PantryIndex | null;
  community: CommunityIndex | null;
  limit?: number;
  userId?: string | null;
}

export interface AiSuggestResult {
  engine: 'ai' | 'rules';
  model?: string;
  cached: boolean;
  fallback?: string;
  resolved: { id: string; name: string; group: string } | null;
  substitutes: SubstituteDTO[];
  excluded: ExcludedDTO[];
}

/** Build graph-compatible candidates from validated AI output (names sanitised, confidence capped). */
export function aiCandidates(out: SuggestOutput, srcId: string, ingredient: string): Candidate[] {
  const seen = new Set<string>();
  const cands: Candidate[] = [];
  for (const item of out.substitutes) {
    const name = sanitizeLabel(item.name, 60);
    if (name.length < 2) continue;
    const key = keyOf(name);
    if (!key || seen.has(key) || key === keyOf(ingredient)) continue;
    seen.add(key);

    // a name the graph already knows keeps the graph's authoritative tags
    const known = resolveNode(name);
    const node: NodeSpec = known ?? {
      id: `ai:${slugify(name) || `item-${cands.length}`}`,
      name: capitalize(name),
      group: 'other',
      aliases: [],
      allergens: item.allergens as AllergenId[],
      flags: [],
      roles: [],
      source: 'ai',
      declared: { vegan: item.vegan, vegetarian: item.vegetarian || item.vegan, glutenFree: item.glutenFree, dairyFree: item.dairyFree, nutFree: item.nutFree },
    };
    const confidence = 0.6;
    cands.push({
      node,
      ratio: Math.round(item.ratio * 100) / 100,
      per: item.per ? sanitizeLabel(item.per, 100) || undefined : undefined,
      contexts: item.contexts,
      flavour: item.flavourImpact,
      texture: item.textureImpact,
      q: edgeQuality({ confidence, flavour: item.flavourImpact, texture: item.textureImpact }),
      confidence,
      hops: 1,
      path: [srcId, node.id],
      source: 'ai',
      notes: sanitizeLabel(item.notes, 160) || 'Suggested by AI: double-check the amount and the label.',
    });
  }
  return cands;
}

const CATEGORY_GROUPS: Record<FoodCategory, Group[]> = {
  vegetable: ['veg_aromatic'],
  fruit: ['nut_seed_fruit'],
  dairy: ['dairy', 'dairy_alt'],
  meat: ['protein'],
  poultry: ['protein'],
  seafood: ['protein'],
  egg: ['egg_binder'],
  grain: ['grain_pasta', 'flour_starch'],
  legume: ['protein'],
  nut_seed: ['nut_seed_fruit'],
  spice_herb: ['herb_spice'],
  oil_fat: ['fat_oil'],
  sweetener: ['sweetener'],
  condiment: ['condiment_liquid'],
  beverage: ['dairy_alt'],
  bakery: ['grain_pasta'],
  other: [],
};

/** Deterministic fallback: graph nodes of the same food family, ranked by token overlap. Low confidence. */
export function categoryNeighbours(text: string, limit = 5): { cands: Candidate[]; srcFood: FoodItem | null } {
  const food = (() => {
    try {
      return findFood(text);
    } catch {
      return null;
    }
  })();
  const groups = food ? CATEGORY_GROUPS[food.category] : [];
  const q = new Set(tokens(keyOf(text)));
  const scored: { node: NodeSpec; score: number }[] = [];
  for (const node of NODES) {
    const inGroup = groups.includes(node.group);
    const nodeTokens = new Set(tokens(keyOf(node.name)));
    for (const a of node.aliases) tokens(keyOf(a)).forEach((t) => nodeTokens.add(t));
    let shared = 0;
    for (const t of q) if (nodeTokens.has(t)) shared++;
    const jaccard = shared / Math.max(1, q.size + nodeTokens.size - shared);
    if (!inGroup && jaccard < 0.15) continue;
    scored.push({ node, score: (inGroup ? 0.5 : 0) + jaccard });
  }
  scored.sort((a, b) => b.score - a.score || a.node.name.localeCompare(b.node.name));
  const confidence = 0.3;
  const cands: Candidate[] = scored.slice(0, limit * 3).map(({ node }) => ({
    node,
    ratio: 1,
    contexts: [...CONTEXTS],
    flavour: 2,
    texture: 2,
    q: edgeQuality({ confidence, flavour: 2, texture: 2 }),
    confidence,
    hops: 1 as const,
    path: [slugify(text), node.id],
    source: 'graph' as const,
    notes: 'Same food family: flavour and texture may differ, so start with a small amount.',
  }));
  return { cands, srcFood: food };
}

/** AI lookup with a rules fallback. Never throws for AI problems. */
export async function aiSubstitutes(input: AiSuggestInput, deps: RankDeps = defaultDeps()): Promise<AiSuggestResult> {
  const limit = input.limit ?? 6;
  const known = resolveNode(input.ingredient);
  const srcNode: NodeSpec =
    known ?? { id: slugify(input.ingredient) || 'ingredient', name: capitalize(sanitizeLabel(input.ingredient, 60)), group: 'other', aliases: [], allergens: [], flags: [], roles: [], source: 'ai' };
  const srcFood = nutriFoodOf(srcNode) ?? findFood(input.ingredient);
  const needGrams = gramsOf(input.qty, srcFood);
  const rc = rankContextFor(
    { context: input.context, reason: input.reason, healthGoal: input.healthGoal, constraints: input.constraints, pantry: input.pantry, community: input.community, qty: input.qty },
    srcNode,
    srcFood
  );
  const resolved = known ? { id: known.id, name: known.name, group: known.group } : null;

  let model: string | undefined;
  let cached = false;
  let cands: Candidate[] = [];
  let engine: 'ai' | 'rules' = 'ai';
  let fallback: string | undefined;

  try {
    const res = await aiJSON({
      feature: 'substitutions:suggest',
      system: SUGGEST_SYSTEM,
      prompt: suggestPrompt(sanitizeLabel(input.ingredient, 60), {
        context: input.context,
        reason: input.reason,
        allergens: [...input.constraints.allergens],
        diets: input.constraints.diets,
      }),
      schema: SuggestSchema,
      tier: 'fast',
      temperature: 0.3,
      maxTokens: 1100,
      cache: { ttlSec: 7 * 24 * 3600 },
      userId: input.userId ?? undefined,
    });
    model = res.model;
    cached = res.cached;
    cands = aiCandidates(res.data, srcNode.id, input.ingredient);
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) console.error('[substitutions] AI suggest failed:', err instanceof Error ? err.message : err);
    cands = [];
  }

  if (cands.length === 0) {
    engine = 'rules';
    fallback = 'category-neighbours';
    cands = categoryNeighbours(input.ingredient, limit).cands.filter((c) => c.node.id !== srcNode.id);
  }

  const { ranked, excluded } = rankSafe(cands, rc, input.constraints, deps, needGrams, limit);
  return { engine, model, cached, fallback, resolved, substitutes: ranked.map((r) => toDTO(r, rc)), excluded };
}

