import { describe, expect, it } from 'vitest';
import { buildCfIndex, cfRow, cfScores } from '@/features/recommendations/lib/collaborative';
import { constraintsFromProfile, evaluateRecipe } from '@/features/recommendations/lib/constraints';
import { extractFeatures, inferCuisine } from '@/features/recommendations/lib/features';
import { PRESETS, blendWeights, buildReasons, confidenceOf, fuse, mmr, robustScale } from '@/features/recommendations/lib/fusion';
import { buildPantryIndex, daysLeft, pantryMatch } from '@/features/recommendations/lib/pantryMatch';
import {
  GRAVITY,
  POSITIVE_MIN,
  affinityMap,
  decay,
  exploreScore,
  popularityScores,
  tasteVectors,
} from '@/features/recommendations/lib/signals';
import { ingredientNorm, sanitizeText, tokenize } from '@/features/recommendations/lib/text';
import { buildModel, prepareUser } from '@/features/recommendations/lib/recommender';
import { buildTfidf, cosine, topSharedTerms } from '@/features/recommendations/lib/tfidf';
import { SIGNAL_KEYS } from '@/features/recommendations/types';
import { DAY, NOW, catalogue, ev, lite } from './fixtures';

describe('text', () => {
  it('strips preparation words and singularises', () => {
    expect(ingredientNorm('2 large ripe Bananas')).toBe('banana');
    expect(ingredientNorm('Chopped Tomatoes (ripe)')).toBe('tomato');
    expect(tokenize('The Classic Mango Lassi')).toEqual(['mango', 'lassi']);
  });
  it('sanitizeText removes html, urls and markdown links', () => {
    const s = sanitizeText('Tasty <b>dish</b> see [here](http://evil.test) https://x.test/a  now');
    expect(s).not.toMatch(/[<>]|http|evil/);
    expect(s).toContain('Tasty');
  });
});

describe('features', () => {
  it('infers cuisine from keywords and respects an explicit cuisine', () => {
    expect(inferCuisine(lite('Chicken Tikka Masala', ['Chicken', 'Garam masala', 'Yogurt']))).toBe('Indian');
    expect(inferCuisine(lite('Spaghetti Carbonara', ['Spaghetti', 'Pancetta', 'Parmesan']))).toBe('Italian');
    expect(inferCuisine(lite('Greek Salad', ['Feta', 'Olives', 'Cucumber']))).toBe('Mediterranean');
    expect(inferCuisine(lite('Mystery', ['Water']), undefined)).toBe('International');
    expect(inferCuisine(lite('Anything', ['x'], { cuisine: 'North Indian' }))).toBe('Indian');
  });
  it('derives flavor traits and ignores system tags', () => {
    const f = extractFeatures(lite('Fiery Curry', ['Green chili', 'Curry paste', 'Cayenne'], { tags: ['ai-generated', 'vk:vegan'] }));
    expect(f.flavors.spicy).toBeGreaterThanOrEqual(0.5);
    expect([...f.terms.keys()].some((t) => t.startsWith('tag:'))).toBe(false);
  });
});

describe('tfidf', () => {
  const recipes = catalogue();
  const index = buildTfidf(recipes.map((r) => ({ id: r.id, terms: extractFeatures(r).terms })));
  const v = (id: string) => index.vectors.get(id)!;

  it('vectors are unit length and cosine is symmetric with cos(x,x)=1', () => {
    expect(cosine(v('tikka'), v('tikka'))).toBeCloseTo(1, 6);
    expect(cosine(v('tikka'), v('palak'))).toBeCloseTo(cosine(v('palak'), v('tikka')), 10);
  });
  it('same-cuisine recipes are closer than cross-cuisine ones', () => {
    expect(cosine(v('tikka'), v('palak'))).toBeGreaterThan(cosine(v('tikka'), v('penne')));
    expect(cosine(v('tikka'), v('palak'))).toBeGreaterThan(cosine(v('tikka'), v('banana')));
  });
  it('idf follows ln((N+1)/(df+1))+1', () => {
    const id = index.termId.get('cuisine:indian')!;
    expect(index.idf[id]).toBeCloseTo(Math.log(7 / 4) + 1, 8);
  });
  it('lists the shared terms that explain a match', () => {
    const shared = topSharedTerms(index, v('tikka'), v('palak'), 3);
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.join(' ')).toMatch(/paneer|cream|garam|indian/i);
  });
});

describe('signals', () => {
  it('exponential decay has a 30-day half-life', () => {
    expect(decay(30)).toBeCloseTo(0.5, 8);
    expect(decay(0)).toBe(1);
    expect(decay(60)).toBeCloseTo(0.25, 8);
  });
  it('affinity: typed weights, view cap, negative dismiss, clamp', () => {
    const a = affinityMap([ev('u', 'a', 'like', 0), ev('u', 'a', 'cook', 0), ev('u', 'a', 'save', 0)], NOW);
    expect(a.get('a')).toBe(5); // 3+5+4 clamped
    const views = affinityMap([ev('u', 'v', 'view', 0), ev('u', 'v', 'view', 0), ev('u', 'v', 'view', 0), ev('u', 'v', 'view', 0)], NOW);
    expect(views.get('v')).toBeCloseTo(0.9, 8); // capped below POSITIVE_MIN: views alone are never a positive
    const d = affinityMap([ev('u', 'x', 'dismiss', 0)], NOW);
    expect(d.get('x')).toBeCloseTo(-4, 8);
    const old = affinityMap([ev('u', 'o', 'like', 30)], NOW);
    expect(old.get('o')).toBeCloseTo(1.5, 8);
    expect(old.get('o')).toBeGreaterThanOrEqual(POSITIVE_MIN); // a 30-day-old like still counts
  });
  it('gravity popularity decreases with age and grows with volume', () => {
    const fresh = popularityScores([ev('u1', 'a', 'like', 1)], NOW).get('a')!;
    const stale = popularityScores([ev('u1', 'a', 'like', 30)], NOW).get('a')!;
    const two = popularityScores([ev('u1', 'a', 'like', 1), ev('u2', 'a', 'like', 1)], NOW).get('a')!;
    expect(fresh).toBeGreaterThan(stale);
    expect(two).toBeCloseTo(2 * fresh, 8);
    expect(fresh).toBeCloseTo(3 / Math.pow(3, GRAVITY), 8);
  });
  it('exploration bonus is monotone decreasing in evidence', () => {
    expect(exploreScore(0)).toBe(1);
    expect(exploreScore(3)).toBeLessThan(exploreScore(1));
  });
  it('Rocchio: positives attract, dismissals produce a negative vector, cuisine prior adds evidence', () => {
    const recipes = catalogue();
    const index = buildTfidf(recipes.map((r) => ({ id: r.id, terms: extractFeatures(r).terms })));
    const t = tasteVectors(index, new Map([['tikka', 3], ['banana', -4]]), ['Italian']);
    expect(t.pos.size).toBeGreaterThan(0);
    expect(t.neg.size).toBeGreaterThan(0);
    expect(t.nHist).toBe(3);
    expect(t.nEff).toBeCloseTo(4.5, 8);
  });
});

describe('collaborative filtering', () => {
  // u1,u2 like tikka+palak; u3 likes palak+chana; u4 likes banana only
  const events = [
    ev('u1', 'tikka', 'like'), ev('u1', 'palak', 'like'),
    ev('u2', 'tikka', 'like'), ev('u2', 'palak', 'like'),
    ev('u3', 'palak', 'like'), ev('u3', 'chana', 'like'),
    ev('u4', 'banana', 'like'),
  ];
  const idx = buildCfIndex(events, NOW);

  it('co-liked items are similar; unrelated items are not', () => {
    const row = cfRow(idx, 'tikka');
    expect(row.get('palak')).toBeGreaterThan(0);
    expect(row.has('banana')).toBe(false);
    expect(cfRow(idx, 'palak').get('tikka')).toBeCloseTo(row.get('palak')!, 10);
  });
  it('shrinkage lowers a one-user overlap compared with a two-user overlap', () => {
    expect(cfRow(idx, 'palak').get('tikka')!).toBeGreaterThan(cfRow(idx, 'palak').get('chana')!);
  });
  it('hand-computed similarity', () => {
    // tikka: users u1,u2 (w=3 each, k=2 -> iuf=1/ln4); palak: u1,u2,u3 (k=2 each)
    const f = 1 / Math.log(4);
    const num = 2 * f * 9;
    const nt = Math.sqrt(2 * f * 9);
    const np = Math.sqrt(3 * f * 9);
    const expected = (num / (nt * np)) * (2 / (2 + 2));
    expect(cfRow(idx, 'tikka').get('palak')).toBeCloseTo(expected, 8);
  });
  it('IUF: an overlap created by a prolific liker is weaker than one from a selective user', () => {
    const e = [
      ev('a', 'x', 'like'), ev('a', 'y', 'like'), // selective user (2 items)
      ev('b', 'x', 'like'), ev('b', 'z', 'like'), ev('b', 'w1', 'like'), ev('b', 'w2', 'like'), ev('b', 'w3', 'like'), ev('b', 'w4', 'like'), // prolific user
    ];
    const row = cfRow(buildCfIndex(e, NOW), 'x');
    expect(row.get('y')!).toBeGreaterThan(row.get('z')!);
  });
  it('cfScores picks the strongest history item as the explanation seed', () => {
    const res = cfScores(idx, [{ id: 'tikka', a: 3 }]);
    expect(res.scores.get('palak')).toBeGreaterThan(0);
    expect(res.seed.get('palak')?.id).toBe('tikka');
    expect(res.scores.has('banana')).toBe(false);
  });
});

describe('pantry match', () => {
  const feats = extractFeatures(lite('Palak Paneer', ['Spinach', 'Paneer', 'Cream', 'Garam masala', 'Salt', 'Olive oil']));
  it('counts coverage over non-staple ingredients and ignores staples', () => {
    const idx = buildPantryIndex([{ name: 'Paneer', expiresAt: null }, { name: 'Baby spinach', expiresAt: null }], NOW);
    const r = pantryMatch(feats.ingredients, idx);
    expect(r.coverage).toBeCloseTo(2 / 4, 8);
    expect(r.matched).toEqual(['Spinach', 'Paneer']);
    expect(r.missing).toEqual(['Cream', 'Garam masala']);
  });
  it('boosts expiring items and never counts expired ones', () => {
    const soon = buildPantryIndex([{ name: 'Paneer', expiresAt: NOW + 1 * DAY }], NOW);
    const later = buildPantryIndex([{ name: 'Paneer', expiresAt: NOW + 30 * DAY }], NOW);
    expect(pantryMatch(feats.ingredients, soon).score).toBeGreaterThan(pantryMatch(feats.ingredients, later).score);
    expect(pantryMatch(feats.ingredients, soon).expiringSoon).toEqual(['Paneer']);
    const expired = buildPantryIndex([{ name: 'Paneer', expiresAt: NOW - DAY }], NOW);
    expect(pantryMatch(feats.ingredients, expired).score).toBe(0);
  });
  it('an empty pantry scores zero; IST day difference is used for days left', () => {
    expect(pantryMatch(feats.ingredients, buildPantryIndex([], NOW)).score).toBe(0);
    expect(daysLeft(NOW + 2 * DAY, NOW)).toBe(2);
  });
});

describe('hard constraints', () => {
  const cache = new Map();
  const ev1 = (title: string, ings: string[], profile: Parameters<typeof constraintsFromProfile>[0]) => {
    const r = lite(title, ings);
    return evaluateRecipe(r, extractFeatures(r), constraintsFromProfile(profile), cache);
  };
  it('drops a peanut recipe for a peanut allergy', () => {
    expect(ev1('Satay', ['Peanut butter', 'Soy sauce'], { allergens: ['peanuts'] }).drop).toBe('allergen');
    expect(ev1('Dal', ['Toor dal', 'Turmeric'], { allergens: ['peanuts'] }).drop).toBeNull();
  });
  it('vegan drops chicken, vegetarian keeps paneer', () => {
    expect(ev1('Chicken curry', ['Chicken breast', 'Onion'], { dietType: 'vegan' }).drop).toBe('diet');
    expect(ev1('Palak Paneer', ['Spinach', 'Paneer'], { dietType: 'vegetarian' }).drop).toBeNull();
  });
  it('dislikes are hard, intolerances are soft with a caution chip', () => {
    expect(ev1('Mushroom soup', ['Mushrooms', 'Cream'], { dislikedIngredients: ['mushroom'] }).drop).toBe('disliked');
    const soft = ev1('Paneer curry', ['Paneer', 'Milk'], { intolerances: ['lactose'] });
    expect(soft.drop).toBeNull();
    expect(soft.cautions).toContain('contains dairy');
  });
});

describe('fusion', () => {
  const allPresent = { content: true, cf: true, popularity: true, pantry: true, explore: true };
  it('weights sum to 1 in every mode and confidence level', () => {
    for (const mode of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      for (const n of [0, 1.5, 3, 12]) {
        const { weights } = blendWeights(mode, n, allPresent);
        expect(SIGNAL_KEYS.reduce((s, k) => s + weights[k], 0)).toBeCloseTo(1, 8);
      }
    }
  });
  it('confidence is monotone; cold start shifts weight to popularity and exploration', () => {
    expect(confidenceOf(0)).toBe(0);
    expect(confidenceOf(3)).toBeGreaterThan(confidenceOf(1));
    const cold = blendWeights('balanced', 0, allPresent).weights;
    const warm = blendWeights('balanced', 20, allPresent).weights;
    expect(cold.content).toBe(0);
    expect(cold.popularity).toBeGreaterThan(warm.popularity);
    expect(warm.content).toBeGreaterThan(0.25);
  });
  it('drops all-zero signals and renormalises', () => {
    const { weights } = blendWeights('balanced', 20, { ...allPresent, pantry: false, cf: false });
    expect(weights.pantry).toBe(0);
    expect(weights.cf).toBe(0);
    expect(SIGNAL_KEYS.reduce((s, k) => s + weights[k], 0)).toBeCloseTo(1, 8);
  });
  it('robustScale clips at 1 and keeps zeros at 0', () => {
    const out = robustScale([0, 1, 2, 3, 100], 0.001);
    expect(out[0]).toBe(0);
    expect(Math.max(...out)).toBe(1);
  });
  it('contributions sum to the score and the biggest one drives the first reason', () => {
    const w = { content: 0.5, cf: 0.2, popularity: 0.1, pantry: 0.1, explore: 0.1 };
    const { score, contributions } = fuse({ content: 0.8, cf: 0.2, popularity: 0.1, pantry: 0, explore: 0 }, w);
    expect(Object.values(contributions).reduce((s, x) => s + x, 0)).toBeCloseTo(score, 10);
    const reasons = buildReasons({ contributions, contentSeed: { title: 'Palak Paneer', cos: 0.6 }, topTerms: [], cfSeedTitle: 'Dal', trendingCount: 0 });
    expect(reasons[0]).toEqual({ kind: 'content', text: 'Because you liked Palak Paneer' });
  });
});

describe('MMR', () => {
  const cands = [
    { id: 'a', score: 1 }, { id: 'a2', score: 0.98 }, { id: 'a3', score: 0.97 }, { id: 'b', score: 0.7 }, { id: 'c', score: 0.6 },
  ];
  const sim = (x: string, y: string) => (x[0] === y[0] ? 0.95 : 0.05);
  it('lambda = 1 reproduces the plain ranking', () => {
    expect(mmr(cands, 3, 1, sim).map((c) => c.id)).toEqual(['a', 'a2', 'a3']);
  });
  it('lower lambda promotes diversity', () => {
    const ids = mmr(cands, 3, 0.5, sim).map((c) => c.id);
    expect(ids).toContain('b');
    expect(ids).toContain('c');
  });
});

describe('taste history under hard constraints', () => {
  it('a liked recipe the user can no longer eat does not define their taste', () => {
    const recipes = [
      ...catalogue(),
      lite('Chicken Curry', ['Chicken breast', 'Onion', 'Tomato', 'Garam masala'], { id: 'chicken', cuisine: 'Indian' }),
    ];
    const model = buildModel({ recipes, events: [], now: NOW });
    const events = [ev('u', 'chicken', 'like', 2), ev('u', 'palak', 'like', 2)];
    const veg = prepareUser(model, { id: 'u', events, profile: { dietType: 'vegetarian' }, pantry: [] }, NOW);
    expect(veg.history.map((h) => h.id)).toEqual(['palak']);
    const any = prepareUser(model, { id: 'u', events, profile: null, pantry: [] }, NOW);
    expect(any.history.map((h) => h.id).sort()).toEqual(['chicken', 'palak']);
    // dismissals survive the filter (negative evidence is always kept)
    const withDismiss = prepareUser(model, { id: 'u', events: [ev('u', 'chicken', 'dismiss', 1)], profile: { dietType: 'vegetarian' }, pantry: [] }, NOW);
    expect(withDismiss.dismissed.has('chicken')).toBe(true);
  });
});
