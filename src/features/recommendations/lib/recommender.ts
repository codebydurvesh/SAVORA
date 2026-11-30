/**
 * The hybrid recommender (pure orchestration over the other lib modules; no I/O).
 *
 *   buildModel()      once per instance / 45 s: TF-IDF index, CF index, gravity popularity, trending counts
 *   prepareUser()     per request: affinities, Rocchio taste vector, constraints, pantry index (fresh user signals)
 *   recommend()       candidates -> hard filters -> 5 signals -> robust scaling -> fusion -> MMR -> reasons
 *   similarTo()       "More like this": content + item-item CF + popularity, constraints applied
 *   onboardingPicks() farthest-first traversal for the taste quiz (cold start)
 *
 * N recipes, L terms/doc, H history, K output, M = 3K pool:  O(N*L + H*CF-row + K*M*L).
 */
import type { AllergenId, DietId } from '@/lib/food/types';
import type {
  Components,
  FilteredCounts,
  ForYouMeta,
  RecBadge,
  RecItem,
  RecipeCardDTO,
  RecMode,
  RecReason,
  SignalKey,
  Tier,
} from '../types';
import { SIGNAL_KEYS } from '../types';
import { buildCfIndex, cfRow, cfScores, type CfIndex, type CfResult } from './collaborative';
import {
  constraintsFromProfile,
  evaluateRecipe,
  SOFT_PENALTY,
  type Constraints,
  type ProfileLite,
  type SafetyCache,
} from './constraints';
import { canonicalCuisine, extractFeatures, totalMinutes, type RecipeFeatures, type RecipeLite } from './features';
import {
  PRESETS,
  SCALE_FLOOR,
  blendWeights,
  buildReasons,
  confidenceOf,
  fuse,
  mmr,
  robustScale,
  zeroComponents,
} from './fusion';
import { buildPantryIndex, pantryMatch, type PantryEntry, type PantryIndex, type PantryResult } from './pantryMatch';
import {
  CF_MIN,
  DAY_MS,
  POSITIVE_MIN,
  affinityMap,
  ageDays,
  exploreScore,
  popularityScores,
  positiveCounts,
  tasteVectors,
  trendingCounts,
  type InteractionEvent,
  type TasteVectors,
} from './signals';
import { buildTfidf, dot, normalize, topSharedTerms, type SparseVec, type TfidfIndex } from './tfidf';

export interface RecModel {
  now: number;
  recipes: Map<string, RecipeLite>;
  features: Map<string, RecipeFeatures>;
  tfidf: TfidfIndex;
  cf: CfIndex;
  popularity: Map<string, number>;
  trending: Map<string, number>;
  positives: Map<string, number>;
  safety: SafetyCache;
  /** the events the model was built from (offline evaluation re-builds the event-derived parts without one of them) */
  events: InteractionEvent[];
}

export interface UserSignals {
  id: string;
  /** this user's events (own interactions + pseudo-events from Recipe.likes / User.favorites) */
  events: InteractionEvent[];
  profile?: ProfileLite | null;
  pantry: PantryEntry[];
}

export function buildModel(input: { recipes: RecipeLite[]; events: InteractionEvent[]; now: number }): RecModel {
  const { now } = input;
  const recipes = new Map(input.recipes.map((r) => [r.id, r]));
  const features = new Map<string, RecipeFeatures>();
  for (const r of input.recipes) features.set(r.id, extractFeatures(r));
  const tfidf = buildTfidf(input.recipes.map((r) => ({ id: r.id, terms: features.get(r.id)!.terms })));
  return {
    now,
    recipes,
    features,
    tfidf,
    cf: buildCfIndex(input.events, now),
    popularity: popularityScores(input.events, now),
    trending: trendingCounts(input.events, now),
    positives: positiveCounts(input.events),
    safety: new Map(),
    events: input.events,
  };
}

/** Same catalogue / TF-IDF, but CF, popularity, trending and exploration rebuilt from a different event list. */
export function withEvents(model: RecModel, events: InteractionEvent[], now = model.now): RecModel {
  return {
    ...model,
    now,
    cf: buildCfIndex(events, now),
    popularity: popularityScores(events, now),
    trending: trendingCounts(events, now),
    positives: positiveCounts(events),
    events,
  };
}

export function toCardDTO(r: RecipeLite, f?: RecipeFeatures): RecipeCardDTO {
  return {
    _id: r.id,
    title: r.title,
    description: r.description.length > 180 ? `${r.description.slice(0, 177)}...` : r.description,
    image: { url: r.imageUrl },
    category: r.category,
    dietType: r.dietType,
    cuisine: f && f.cuisine !== 'International' ? f.cuisine : r.cuisine,
    tags: r.tags,
    prepTime: r.prepTime,
    cookTime: r.cookTime,
    totalTime: totalMinutes(r),
    difficulty: r.difficulty,
    servings: r.servings,
    likeCount: r.likes.length,
    source: r.source,
    allergens: (r.allergens ?? []) as AllergenId[],
    dietTags: (r.dietTags ?? []) as DietId[],
    calories: r.calories,
    protein: r.protein,
  };
}

// ------------------------------------------------------------------------------------------------
// per-request user context
// ------------------------------------------------------------------------------------------------

export interface UserContext {
  id: string;
  aff: Map<string, number>;
  cons: Constraints;
  dismissed: Set<string>;
  cooked: Set<string>;
  /** a >= 1.5 */
  history: { id: string; a: number }[];
  taste: TasteVectors;
  posN: SparseVec;
  prefs: string[];
  pantry: PantryIndex;
}

export function prepareUser(model: RecModel, user: UserSignals, now: number): UserContext {
  const cons = constraintsFromProfile(user.profile);
  const aff = affinityMap(user.events, now);
  // A favourite the user can no longer eat (profile changed, or a seeded favourite that conflicts with it) must not
  // define their taste, drive collaborative filtering or show up in an explanation.
  if (cons.active) {
    for (const [id, a] of [...aff]) {
      const r = model.recipes.get(id);
      const f = model.features.get(id);
      if (a > 0 && r && f && evaluateRecipe(r, f, cons, model.safety).drop) aff.delete(id);
    }
  }
  const prefs = [
    ...new Set((user.profile?.cuisinePreferences ?? []).map((c) => canonicalCuisine(c)).filter((c): c is string => !!c)),
  ];
  const taste = tasteVectors(model.tfidf, aff, prefs);
  const dismissed = new Set<string>();
  const cooked = new Set<string>();
  for (const e of user.events) {
    if (e.type === 'dismiss' && ageDays(e.at, now) <= 30) dismissed.add(e.recipe);
    if (e.type === 'cook' && ageDays(e.at, now) <= 14) cooked.add(e.recipe);
  }
  return {
    id: user.id,
    aff,
    cons,
    dismissed,
    cooked,
    history: [...aff].filter(([, a]) => a >= POSITIVE_MIN).map(([id, a]) => ({ id, a })),
    taste,
    posN: normalize(taste.pos),
    prefs,
    pantry: buildPantryIndex(user.pantry, now),
  };
}

export interface Candidate {
  r: RecipeLite;
  f: RecipeFeatures;
  cautions: string[];
}

/** Hard filtering shared by For-you and mood search. Never relaxes allergens. */
export function eligible(
  model: RecModel,
  ctx: UserContext | null,
  opts: { excludeSeen?: boolean; category?: string; maxMinutes?: number }
): { list: Candidate[]; filtered: FilteredCounts } {
  const filtered: FilteredCounts = { allergen: 0, diet: 0, disliked: 0, dismissed: 0, seen: 0 };
  const list: Candidate[] = [];
  const seenIds = ctx ? new Set([...ctx.history.map((h) => h.id), ...ctx.cooked]) : null;
  for (const r of model.recipes.values()) {
    if (r.variantOf) continue;
    if (ctx && r.authorId === ctx.id) continue;
    if (opts.category && r.category !== opts.category) continue;
    if (opts.maxMinutes && totalMinutes(r) > opts.maxMinutes) continue;
    if (ctx?.dismissed.has(r.id)) {
      filtered.dismissed++;
      continue;
    }
    const f = model.features.get(r.id)!;
    let cautions: string[] = [];
    if (ctx) {
      const ev = evaluateRecipe(r, f, ctx.cons, model.safety);
      if (ev.drop) {
        filtered[ev.drop]++;
        continue;
      }
      cautions = ev.cautions;
    }
    if (opts.excludeSeen && seenIds?.has(r.id)) {
      filtered.seen++;
      continue;
    }
    list.push({ r, f, cautions });
  }
  return { list, filtered };
}

export const simBetween = (model: RecModel) => (a: string, b: string): number => {
  const va = model.tfidf.vectors.get(a);
  const vb = model.tfidf.vectors.get(b);
  return va && vb ? dot(va, vb) : 0;
};

function badgesFor(model: RecModel, r: RecipeLite, now: number): RecBadge[] {
  const out: RecBadge[] = [];
  if ((model.trending.get(r.id) ?? 0) >= 2) out.push('trending');
  if (now - r.createdAt < 7 * DAY_MS) out.push('new');
  if (r.source === 'ai') out.push('ai');
  return out;
}

// ------------------------------------------------------------------------------------------------
// For you
// ------------------------------------------------------------------------------------------------

export interface RecommendOptions {
  mode: RecMode;
  limit: number;
  category?: string;
  maxMinutes?: number;
  now: number;
}

export interface RecommendResult {
  items: RecItem[];
  meta: ForYouMeta;
  ctx: UserContext | null;
}

export interface PoolEntry {
  c: Candidate;
  pm: PantryResult | null;
}

export interface Scored extends PoolEntry {
  id: string;
  components: Components;
  contributions: Components;
  score: number;
}

export interface ScoredPool {
  scored: Scored[];
  weights: Components;
  confidence: number;
  hasTaste: boolean;
  cf: CfResult;
}

/** Pantry-match every candidate (when the user has a pantry). */
export function poolOf(list: Candidate[], ctx: UserContext | null): PoolEntry[] {
  return list.map((c) => ({ c, pm: ctx && ctx.pantry.size > 0 ? pantryMatch(c.f.ingredients, ctx.pantry) : null }));
}

/** The five signals -> robust scaling -> cold-start blended weights -> fused score (intolerances x0.6). */
export function scorePool(model: RecModel, ctx: UserContext | null, pool: PoolEntry[], mode: RecMode): ScoredPool {
  const hasTaste = !!ctx && ctx.posN.size > 0;
  const negN = ctx && ctx.taste.neg.size ? normalize(ctx.taste.neg) : null;
  const content = pool.map(({ c }) => {
    if (!ctx || !hasTaste) return 0;
    const v = model.tfidf.vectors.get(c.r.id)!;
    return Math.max(0, dot(ctx.posN, v) - 0.5 * (negN ? dot(negN, v) : 0));
  });
  const cfHistory = ctx ? ctx.history.filter((h) => h.a >= CF_MIN) : [];
  const cf: CfResult = cfHistory.length ? cfScores(model.cf, cfHistory) : { scores: new Map(), seed: new Map() };

  const comp = {
    content: robustScale(content, SCALE_FLOOR.content),
    cf: robustScale(pool.map(({ c }) => cf.scores.get(c.r.id) ?? 0), SCALE_FLOOR.cf),
    popularity: robustScale(pool.map(({ c }) => model.popularity.get(c.r.id) ?? 0), SCALE_FLOOR.popularity),
    pantry: pool.map(({ pm }) => pm?.score ?? 0),
    explore: pool.map(({ c }) => exploreScore(model.positives.get(c.r.id) ?? 0)),
  };
  const present = Object.fromEntries(
    SIGNAL_KEYS.map((k) => [k, k === 'explore' ? pool.length > 0 : comp[k].some((v) => v > 0)])
  ) as Record<SignalKey, boolean>;
  const { weights, confidence } = blendWeights(mode, ctx?.taste.nEff ?? 0, present);

  const scored = pool.map((entry, i): Scored => {
    const components: Components = {
      content: comp.content[i],
      cf: comp.cf[i],
      popularity: comp.popularity[i],
      pantry: comp.pantry[i],
      explore: comp.explore[i],
    };
    const fused = fuse(components, weights);
    const factor = entry.c.cautions.length ? SOFT_PENALTY : 1;
    const contributions = zeroComponents();
    for (const k of SIGNAL_KEYS) contributions[k] = fused.contributions[k] * factor;
    return { ...entry, id: entry.c.r.id, components, contributions, score: fused.score * factor };
  });
  return { scored, weights, confidence, hasTaste, cf };
}

export const byScore = (a: Scored, b: Scored): number =>
  b.score - a.score || b.components.popularity - a.components.popularity || a.c.r.title.localeCompare(b.c.r.title);

/** Scored candidate -> API item with explanation reasons (`extra` reasons, e.g. mood matches, come first). */
export function renderItem(
  model: RecModel,
  ctx: UserContext | null,
  s: Scored,
  pool: Pick<ScoredPool, 'cf' | 'hasTaste'>,
  now: number,
  extra: RecReason[] = [],
  score = s.score
): RecItem {
  const v = model.tfidf.vectors.get(s.id)!;
  let contentSeed: { title: string; cos: number } | undefined;
  if (ctx) {
    let best = 0;
    for (const h of ctx.history) {
      const hv = h.id === s.id ? undefined : model.tfidf.vectors.get(h.id);
      if (!hv) continue;
      const cos = dot(hv, v);
      if (h.a * cos > best) {
        best = h.a * cos;
        contentSeed = { title: model.recipes.get(h.id)!.title, cos };
      }
    }
  }
  const cfSeedId = pool.cf.seed.get(s.id)?.id;
  const own = buildReasons({
    contributions: s.contributions,
    contentSeed,
    topTerms: ctx && pool.hasTaste ? topSharedTerms(model.tfidf, ctx.posN, v, 2) : [],
    cfSeedTitle: cfSeedId ? model.recipes.get(cfSeedId)?.title : undefined,
    trendingCount: model.trending.get(s.id) ?? 0,
    pantry: s.pm ?? undefined,
    cuisineMatch: ctx?.prefs.includes(s.c.f.cuisine) ? s.c.f.cuisine : undefined,
  });
  return {
    recipe: toCardDTO(s.c.r, s.c.f),
    score: Math.max(0, Math.min(1, score)),
    components: s.components,
    contributions: s.contributions,
    reasons: [...extra, ...own].slice(0, 3),
    pantry: s.pm && s.pm.matched.length + s.pm.missing.length > 0 ? s.pm : undefined,
    badges: badgesFor(model, s.c.r, now),
    cautions: s.c.cautions,
  };
}

export function recommend(model: RecModel, user: UserSignals | null, opts: RecommendOptions): RecommendResult {
  const { now } = opts;
  const mode: RecMode = user ? opts.mode : 'trending';
  const ctx = user ? prepareUser(model, user, now) : null;
  const { list, filtered } = eligible(model, ctx, {
    excludeSeen: !!ctx && mode !== 'pantry',
    category: opts.category,
    maxMinutes: opts.maxMinutes,
  });

  // pantry mode: only recipes you can actually (partly) cook, unless that leaves too little to show
  let pool = poolOf(list, ctx);
  if (mode === 'pantry' && ctx && ctx.pantry.size > 0) {
    const cookable = pool.filter((p) => (p.pm?.coverage ?? 0) > 0);
    if (cookable.length >= 3) pool = cookable;
  }

  const sp = scorePool(model, ctx, pool, mode);
  sp.scored.sort(byScore);
  const poolSize = Math.min(sp.scored.length, Math.max(opts.limit * 3, opts.limit));
  const picked = mmr(sp.scored.slice(0, poolSize), opts.limit, PRESETS[mode].lambda, simBetween(model));
  const items = picked.map((s) => renderItem(model, ctx, s, sp, now));

  // Tiny catalogues: when almost everything was already liked / cooked, top the feed up with those favourites
  // (clearly labelled) instead of showing an empty page.
  const minItems = Math.min(opts.limit, 6);
  if (ctx && mode !== 'pantry' && items.length < minItems) {
    const shown = new Set(items.map((i) => i.recipe._id));
    const again = eligible(model, ctx, { excludeSeen: false, category: opts.category, maxMinutes: opts.maxMinutes }).list.filter(
      (c) => !shown.has(c.r.id)
    );
    const sp2 = scorePool(model, ctx, poolOf(again, ctx), mode);
    sp2.scored.sort(byScore);
    for (const s of sp2.scored.slice(0, minItems - items.length)) {
      items.push(renderItem(model, ctx, s, sp2, now, [{ kind: 'content', text: 'A favourite worth cooking again' }]));
    }
  }

  const nHist = ctx?.taste.nHist ?? 0;
  const tier: Tier = !ctx ? 'anonymous' : nHist === 0 ? 'cold' : confidenceOf(nHist) < 0.8 ? 'sparse' : 'warm';
  return {
    items,
    ctx,
    meta: {
      engine: 'rules',
      algorithm: 'hybrid-v1',
      mode,
      tier,
      personalised: tier === 'sparse' || tier === 'warm',
      weights: sp.weights,
      confidence: sp.confidence,
      candidates: list.length,
      filtered,
      constraints: { diet: ctx?.cons.diet ?? 'none', allergens: ctx?.cons.allergens ?? [], disliked: ctx?.cons.disliked ?? [] },
      pantryItems: ctx?.pantry.size ?? 0,
    },
  };
}

// ------------------------------------------------------------------------------------------------
// More like this
// ------------------------------------------------------------------------------------------------

/** 0.60 content + 0.30 item-item CF + 0.10 popularity (zero signals dropped), then MMR lambda 0.8. */
export function similarTo(
  model: RecModel,
  seedId: string,
  user: UserSignals | null,
  opts: { limit: number; now: number }
): RecItem[] {
  const seed = model.recipes.get(seedId);
  const sv = model.tfidf.vectors.get(seedId);
  if (!seed || !sv) return [];
  const ctx = user ? prepareUser(model, user, opts.now) : null;
  const { list } = eligible(model, ctx, {});
  const cands = list.filter(
    ({ r }) => r.id !== seedId && r.id !== seed.variantOf && r.variantOf !== seedId
  );
  const row = cfRow(model.cf, seedId);
  const raw = {
    content: cands.map(({ r }) => dot(sv, model.tfidf.vectors.get(r.id)!)),
    cf: cands.map(({ r }) => row.get(r.id) ?? 0),
    popularity: cands.map(({ r }) => model.popularity.get(r.id) ?? 0),
  };
  const scaled = {
    content: raw.content,
    cf: robustScale(raw.cf, SCALE_FLOOR.cf),
    popularity: robustScale(raw.popularity, SCALE_FLOOR.popularity),
  };
  const base = { content: 0.6, cf: 0.3, popularity: 0.1 };
  const live = (Object.keys(base) as (keyof typeof base)[]).filter((k) => scaled[k].some((v) => v > 0));
  const total = live.reduce((s, k) => s + base[k], 0) || 1;
  const scored = cands.map((c, i) => {
    const contributions = zeroComponents();
    let score = 0;
    for (const k of live) {
      const key: SignalKey = k;
      contributions[key] = (base[k] / total) * scaled[k][i];
      score += contributions[key];
    }
    const factor = c.cautions.length ? SOFT_PENALTY : 1;
    for (const k of live) contributions[k] *= factor;
    return { id: c.r.id, c, score: score * factor, contributions, cos: raw.content[i], cfv: raw.cf[i] };
  });
  scored.sort((a, b) => b.score - a.score || a.c.r.title.localeCompare(b.c.r.title));
  const picked = mmr(scored.slice(0, opts.limit * 3), opts.limit, 0.8, simBetween(model));
  return picked.map((s) => {
    const shared = topSharedTerms(model.tfidf, sv, model.tfidf.vectors.get(s.id)!, 2);
    const reasons = [] as RecItem['reasons'];
    if (shared.length) reasons.push({ kind: 'similar', text: `Shares ${shared.join(', ')}` });
    if (s.cfv > 0.02) reasons.push({ kind: 'cf', text: 'Cooks who liked this also liked it' });
    if (!reasons.length) reasons.push({ kind: 'similar', text: `Similar to ${seed.title}` });
    return {
      recipe: toCardDTO(s.c.r, s.c.f),
      score: Math.min(1, s.score),
      components: { ...zeroComponents(), content: s.cos, cf: Math.min(1, s.cfv) },
      contributions: s.contributions,
      reasons,
      badges: badgesFor(model, s.c.r, opts.now),
      cautions: s.c.cautions,
    };
  });
}

// ------------------------------------------------------------------------------------------------
// Cold start: taste-quiz picks
// ------------------------------------------------------------------------------------------------

/** Farthest-first traversal on content vectors, seeded with the most popular eligible recipe: O(k * N * L). */
export function onboardingPicks(model: RecModel, profile: ProfileLite | null | undefined, k: number, now: number): RecItem[] {
  const cons = constraintsFromProfile(profile);
  const ctx: UserContext = {
    id: '',
    aff: new Map(),
    cons,
    dismissed: new Set(),
    cooked: new Set(),
    history: [],
    taste: { pos: new Map(), neg: new Map(), nHist: 0, nEff: 0 },
    posN: new Map(),
    prefs: [],
    pantry: { keys: new Map(), phrases: [], size: 0 },
  };
  const { list } = eligible(model, ctx, {});
  if (list.length === 0) return [];
  const byPop = [...list].sort((a, b) => (model.popularity.get(b.r.id) ?? 0) - (model.popularity.get(a.r.id) ?? 0));
  const chosen = [byPop[0]];
  const minDist = new Map<string, number>();
  const sim = simBetween(model);
  while (chosen.length < Math.min(k, list.length)) {
    const last = chosen[chosen.length - 1];
    let best: Candidate | null = null;
    let bestDist = -1;
    for (const c of list) {
      if (chosen.includes(c)) continue;
      const d = Math.min(minDist.get(c.r.id) ?? 2, 1 - sim(c.r.id, last.r.id));
      minDist.set(c.r.id, d);
      if (d > bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen.map((c) => ({
    recipe: toCardDTO(c.r, c.f),
    score: 0,
    components: zeroComponents(),
    contributions: zeroComponents(),
    reasons: [{ kind: 'explore' as const, text: 'Tap if you would happily eat this' }],
    badges: badgesFor(model, c.r, now),
    cautions: c.cautions,
  }));
}
