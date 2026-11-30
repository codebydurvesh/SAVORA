import { describe, expect, it } from 'vitest';
import type { FoodItem } from '@/lib/food';
import {
  REASON_WEIGHTS,
  bayes,
  buildWhy,
  communityMultiplier,
  contextFit,
  rankCandidates,
  scoreCandidate,
  toDTO,
  type RankContext,
} from '@/features/substitutions/lib/ranking';
import { inferContext } from '@/features/substitutions/lib/context';
import { getNode } from '@/features/substitutions/lib/graph';
import { CONTEXTS, REASONS, type Candidate, type NodeSpec, type RankDeps } from '@/features/substitutions/types';

const mkNode = (id: string, over: Partial<NodeSpec> = {}): NodeSpec => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  group: 'other',
  aliases: [],
  allergens: [],
  flags: [],
  roles: ['fat'],
  source: 'graph',
  ...over,
});

const cand = (id: string, q: number, over: Partial<Candidate> = {}): Candidate => ({
  node: mkNode(id),
  ratio: 1,
  contexts: [...CONTEXTS],
  flavour: 1,
  texture: 1,
  q,
  confidence: q,
  hops: 1,
  path: ['src', id],
  source: 'graph',
  notes: 'note',
  ...over,
});

const zero = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
const food = (id: string, calories: number, price: number, extra: Partial<typeof zero> = {}): FoodItem =>
  ({ id, name: id, aliases: [], category: 'other', per100g: { ...zero, calories, ...extra }, allergens: [], pricePer100g: price }) as unknown as FoodItem;

const FOODS: Record<string, FoodItem> = {
  src: food('src', 700, 50, { saturatedFat: 40 }),
  a: food('a', 700, 50, { saturatedFat: 40 }), // identical to source, expensive
  b: food('b', 300, 5, { fiber: 8, protein: 10 }), // cheap and lean
  c: food('c', 900, 90, { saturatedFat: 60 }),
};
const deps: RankDeps = { food: (n) => FOODS[n.id] ?? null, now: new Date('2026-01-01') };

const baseRc = (over: Partial<RankContext> = {}): RankContext => ({
  context: 'cooking',
  reason: 'any',
  healthGoal: 'maintain',
  diets: [],
  srcNode: mkNode('src'),
  srcFood: FOODS.src,
  pantry: null,
  community: null,
  ...over,
});

describe('ranking weights', () => {
  it('every reason has weights that sum to 1', () => {
    for (const r of REASONS) {
      const w = REASON_WEIGHTS[r];
      expect(w.G + w.C + w.P + w.K + w.N).toBeCloseTo(1, 6);
    }
  });
});

describe('scoreCandidate / rankCandidates', () => {
  it('reason changes the order: cheaper and healthier favour the cheap lean option, any favours the closest match', () => {
    const list = [cand('a', 0.9), cand('b', 0.6)];
    expect(rankCandidates(list, baseRc({ reason: 'any' }), deps, 100)[0].cand.node.id).toBe('a');
    expect(rankCandidates(list, baseRc({ reason: 'cheaper' }), deps, 100)[0].cand.node.id).toBe('b');
    expect(rankCandidates(list, baseRc({ reason: 'healthier' }), deps, 100)[0].cand.node.id).toBe('b');
  });

  it('pantry stock matters most for "unavailable" and the renormalised anonymous score stays in range', () => {
    const list = [cand('a', 0.9), cand('b', 0.6)];
    const pantry = new Map([['b', { name: 'b', grams: 500, expiresInDays: 10 }]]);
    const withPantry = rankCandidates(list, baseRc({ reason: 'unavailable', pantry }), deps, 100);
    expect(withPantry[0].cand.node.id).toBe('b');
    expect(withPantry[0].pantry).toEqual({ have: true, enough: true, expiresInDays: 10 });
    expect(withPantry.find((s) => s.cand.node.id === 'a')!.pantry).toEqual({ have: false, enough: null });

    const anon = rankCandidates(list, baseRc({ reason: 'unavailable', pantry: null }), deps, 100);
    expect(anon[0].breakdown.pantry).toBeNull();
    for (const s of anon) expect(s.score).toBeGreaterThanOrEqual(0);
    for (const s of anon) expect(s.score).toBeLessThanOrEqual(100);
  });

  it('partial stock and use-soon expiry change the pantry term', () => {
    const rc = (p: Map<string, { name: string; grams: number | null; expiresInDays: number | null }>) => baseRc({ pantry: p });
    const full = scoreCandidate(cand('b', 0.6), rc(new Map([['b', { name: 'b', grams: 1000, expiresInDays: 20 }]])), deps, 100);
    const half = scoreCandidate(cand('b', 0.6), rc(new Map([['b', { name: 'b', grams: 50, expiresInDays: 20 }]])), deps, 100);
    const soon = scoreCandidate(cand('b', 0.6), rc(new Map([['b', { name: 'b', grams: 1000, expiresInDays: 2 }]])), deps, 100);
    expect(half.breakdown.pantry!).toBeLessThan(full.breakdown.pantry!);
    expect(half.pantry?.enough).toBe(false);
    expect(soon.breakdown.pantry!).toBeGreaterThanOrEqual(full.breakdown.pantry!);
    expect(scoreCandidate(cand('b', 0.6), rc(new Map([['b', { name: 'b', grams: null, expiresInDays: null }]])), deps, 100).pantry?.enough).toBeNull();
  });

  it('computes equivalent-amount nutrition and cost deltas and rewards leaner options', () => {
    const b = scoreCandidate(cand('b', 0.6), baseRc(), deps, 200);
    expect(b.nutritionDelta?.calories).toBe(-800); // (300 - 700) kcal per 100 g x 2
    expect(b.costDelta).toEqual({ amount: -90, pct: -90 });
    const c = scoreCandidate(cand('c', 0.6), baseRc(), deps, 200);
    expect(b.breakdown.nutrition).toBeGreaterThan(c.breakdown.nutrition);
    expect(b.breakdown.cost).toBeGreaterThan(c.breakdown.cost);
  });

  it('unknown catalogue data gives neutral terms and null deltas (never NaN)', () => {
    const unknown = scoreCandidate(cand('zzz', 0.6), baseRc(), deps, 100);
    expect(unknown.nutritionDelta).toBeNull();
    expect(unknown.costDelta).toBeNull();
    expect(unknown.breakdown.nutrition).toBe(0.5);
    expect(unknown.breakdown.cost).toBe(0.5);
    expect(Number.isFinite(unknown.score)).toBe(true);
  });

  it('goal-aware nutrition: a muscle goal prefers protein, a weight-loss goal prefers fewer calories', () => {
    const protein = { ...cand('b', 0.6) };
    const muscle = scoreCandidate(protein, baseRc({ healthGoal: 'muscle', reason: 'healthier' }), deps, 100);
    const lose = scoreCandidate(protein, baseRc({ healthGoal: 'lose', reason: 'healthier' }), deps, 100);
    expect(muscle.breakdown.nutrition).toBeGreaterThan(0.5);
    expect(lose.breakdown.nutrition).toBeGreaterThan(0.5);
    const heavy = scoreCandidate(cand('c', 0.6), baseRc({ healthGoal: 'lose', reason: 'healthier' }), deps, 100);
    expect(heavy.breakdown.nutrition).toBeLessThan(0.5);
  });

  it('context fit: ideal > adjacent > poor, and the score follows', () => {
    expect(contextFit(['baking'], 'baking')).toBe('ideal');
    expect(contextFit(['frying'], 'cooking')).toBe('adjacent');
    expect(contextFit(['raw'], 'baking')).toBe('poor');
    const ideal = scoreCandidate(cand('a', 0.8, { contexts: ['baking'] }), baseRc({ context: 'baking' }), deps, 100);
    const adjacent = scoreCandidate(cand('a', 0.8, { contexts: ['frying'] }), baseRc({ context: 'cooking' }), deps, 100);
    const poor = scoreCandidate(cand('a', 0.8, { contexts: ['raw'] }), baseRc({ context: 'baking' }), deps, 100);
    expect(ideal.score).toBeGreaterThan(adjacent.score);
    expect(adjacent.score).toBeGreaterThan(poor.score);
    expect(poor.contextFit).toBe('poor');
  });

  it('ties are broken deterministically: hops, then confidence, then name', () => {
    const list = [cand('b', 0.5, { confidence: 0.5 }), cand('a', 0.5, { confidence: 0.5 })];
    const ranked = rankCandidates(list, baseRc({ srcFood: null }), { food: () => null, now: deps.now }, null);
    expect(ranked.map((r) => r.cand.node.id)).toEqual(['a', 'b']);
  });

  it('toDTO exposes the contract fields, scaled quantity and the rule-based why', () => {
    const sc = scoreCandidate(cand('b', 0.6, { ratio: 0.75 }), baseRc({ origQty: '1 cup', srcNode: getNode('butter') ?? mkNode('src') }), deps, 100);
    const dto = toDTO(sc, baseRc({ origQty: '1 cup', srcNode: getNode('butter') ?? mkNode('src') }));
    expect(dto).toMatchObject({ name: 'B', ratio: 0.75, ratioLabel: '1 : 3/4', scaledQty: '3/4 cup', source: 'graph', hops: 1 });
    expect(typeof dto.score).toBe('number');
    expect(dto.notes).toBe('note');
    expect(dto.why).toMatch(/flavour change/);
    expect(dto.breakdown.graph).toBeGreaterThan(0);
  });
});

describe('community ranking (Bayesian smoothing)', () => {
  it('is monotone in votes and bounded to +-15% (+personal vote)', () => {
    expect(bayes(0, 0, 0.8)).toBeCloseTo(0.8);
    expect(bayes(10, 0, 0.8)).toBeGreaterThan(bayes(2, 0, 0.8));
    expect(bayes(0, 10, 0.8)).toBeLessThan(bayes(0, 2, 0.8));
    expect(communityMultiplier(100000, 0, 0.8, null)).toBeLessThanOrEqual(1.15);
    expect(communityMultiplier(100000, 0, 0.8, null)).toBeGreaterThan(1.14);
    expect(communityMultiplier(0, 100000, 0.8, null)).toBeGreaterThanOrEqual(0.85);
    expect(communityMultiplier(0, 0, 0.8, 1)).toBeGreaterThan(communityMultiplier(0, 0, 0.8, null));
    expect(communityMultiplier(0, 0, 0.8, -1)).toBeLessThan(communityMultiplier(0, 0, 0.8, null));
  });

  it('votes move a direct edge up or down but a few votes cannot beat a clearly better match', () => {
    const rc = baseRc({ srcNode: mkNode('src'), community: new Map([['src>b', { up: 0, down: 40, mine: null }]]) });
    const noVotes = scoreCandidate(cand('b', 0.6, { directEdge: { from: 'src', to: 'b', ratio: 1, contexts: ['cooking'], flavour: 1, texture: 1, confidence: 0.6, note: '' } }), baseRc(), deps, 100);
    const downvoted = scoreCandidate(cand('b', 0.6, { directEdge: { from: 'src', to: 'b', ratio: 1, contexts: ['cooking'], flavour: 1, texture: 1, confidence: 0.6, note: '' } }), rc, deps, 100);
    expect(downvoted.breakdown.graph).toBeLessThan(noVotes.breakdown.graph);
    expect(downvoted.community).toEqual({ up: 0, down: 40, mine: null });
    expect(downvoted.breakdown.graph).toBeGreaterThan(noVotes.breakdown.graph * 0.8);
  });

  it('2-hop paths ignore community votes', () => {
    const rc = baseRc({ community: new Map([['src>b', { up: 50, down: 0, mine: 1 }]]) });
    const s = scoreCandidate(cand('b', 0.4, { hops: 2, path: ['src', 'mid', 'b'] }), rc, deps, 100);
    expect(s.community).toBeUndefined();
    expect(s.breakdown.graph).toBe(0.4);
  });
});

describe('buildWhy', () => {
  it('names the shared functional role', () => {
    const butter = getNode('butter')!;
    const ghee = getNode('ghee')!;
    expect(buildWhy(butter, ghee, { flavour: 1, texture: 0 })).toMatch(/fat/);
    expect(buildWhy(null, ghee, { flavour: 3, texture: 3 })).toMatch(/strong flavour/);
  });
});

describe('cooking context inference', () => {
  const steps = (...s: string[]) => s.map((instruction, i) => ({ stepNumber: i + 1, instruction }));
  it('baking: leaveners, oven and batter words', () => {
    expect(
      inferContext({
        category: 'Breakfast',
        ingredients: [{ name: 'All-purpose flour' }, { name: 'Baking powder' }, { name: 'Sugar' }, { name: 'Eggs' }],
        steps: steps('Mix the batter.', 'Cook until bubbles form on the surface.'),
      }).context
    ).toBe('baking');
    expect(inferContext({ category: 'Dessert', ingredients: [{ name: 'Flour' }], steps: steps('Preheat the oven to 180C and bake for 30 minutes.') }).context).toBe('baking');
  });
  it('cooking, frying and raw', () => {
    expect(inferContext({ category: 'Dinner', ingredients: [{ name: 'Pasta' }], steps: steps('Boil the pasta.', 'Stir in the sauce and simmer.') }).context).toBe('cooking');
    expect(inferContext({ category: 'Snack', ingredients: [{ name: 'Gram flour' }], steps: steps('Deep fry the pakoras until crisp.') }).context).toBe('frying');
    expect(inferContext({ category: 'Lunch', ingredients: [{ name: 'Lettuce' }], steps: steps('Toss the lettuce with the dressing.', 'Chill before serving.') }).context).toBe('raw');
    expect(inferContext({ category: 'Beverage', ingredients: [{ name: 'Mango' }], steps: steps('Blend everything until smooth.') }).context).toBe('raw');
  });
  it('defaults to cooking with no information', () => {
    expect(inferContext({}).context).toBe('cooking');
  });
});
