import { describe, expect, it } from 'vitest';
import { parseRecipeIngredient } from '@/lib/food';
import { defaultEnv } from '@/features/shopping-list/lib/defaultEnv';
import { canonicalName, normalizeLine, pickAlternative, singular, splitCompound } from '@/features/shopping-list/lib/normalize';
import { scaleFactor, collectRecipeRequirements, aggregate } from '@/features/shopping-list/lib/aggregate';

const norm = (name: string, quantity: string, factor = 1) => normalizeLine({ name, quantity }, defaultEnv, factor, { recipe: 'r', title: 'T' });

describe('normalize: names', () => {
  it('canonicalises names (prep/size words, plurals, parentheses)', () => {
    expect(canonicalName('Fresh Chopped Tomatoes')).toBe('tomato');
    expect(canonicalName('Red Bell Peppers (mixed colors)')).toBe('red bell pepper');
    expect(singular('berries')).toBe('berry');
    expect(singular('potatoes')).toBe('potato');
    expect(singular('glass')).toBe('glass');
  });

  it('picks the first resolvable alternative and splits compounds only when every part is a food', () => {
    expect(defaultEnv.findFood(pickAlternative('Pancetta or bacon', defaultEnv))?.id).toBe('bacon');
    expect(pickAlternative('Mystery or onion', defaultEnv)).toBe('onion');
    expect(splitCompound('Salt and pepper', defaultEnv)).toEqual(['Salt', 'pepper']);
    expect(splitCompound('Mac and cheese blorp', defaultEnv)).toEqual(['Mac and cheese blorp']);
  });
});

describe('normalize: ingredient lines', () => {
  it('turns "Salt and pepper to taste" into two unquantified requirements', () => {
    const r = norm('Salt and pepper', 'to taste');
    expect(r.reqs).toHaveLength(2);
    expect(r.reqs.every((x) => x.unquantified && x.gross === 0)).toBe(true);
    expect(r.unparsed).toBe(false);
  });

  it('uses the upper bound of a range ("2-3 tsp" == "3 tsp")', () => {
    const range = norm('Baking powder', '2-3 tsp').reqs[0];
    const three = norm('Baking powder', '3 tsp').reqs[0];
    expect(range.gross).toBeCloseTo(three.gross, 1);
  });

  it('flags optional lines and keeps them as requirements', () => {
    const r = norm('Chilli flakes (optional)', '1 tsp').reqs[0];
    expect(r.optional).toBe(true);
    expect(r.gross).toBeGreaterThan(0);
  });

  it('counts eggs in pieces and scales by the factor', () => {
    const one = norm('Eggs', '2').reqs[0];
    const four = norm('Eggs', '2', 2).reqs[0];
    expect(one.unit).toBe('piece');
    expect(one.gross).toBe(2);
    expect(four.gross).toBe(4);
  });

  it('keeps coconut milk (a liquid) in ml', () => {
    const r = norm('Coconut milk', '400ml can').reqs[0];
    expect(r.unit).toBe('ml');
    expect(r.gross).toBe(400);
  });

  it('does not drop text it cannot understand: reports it as unparsed', () => {
    const r = norm('Mystery thing', 'xyz');
    expect(r.unparsed).toBe(true);
    expect(r.reqs[0].unquantified).toBe(true);
    expect(r.reqs[0].estimated).toBe(true);
    expect(r.reqs[0].key).toContain('mystery');
  });

  it('records which recipe asked for what', () => {
    const r = normalizeLine({ name: 'Basmati Rice', quantity: '200 g' }, defaultEnv, 1, { recipe: 'abc', title: 'Pulao' }).reqs[0];
    expect(r.sources).toEqual([{ recipe: 'abc', title: 'Pulao', qty: 200 }]);
  });

  it('ignores empty names', () => {
    expect(norm('   ', '1 cup').reqs).toEqual([]);
  });
});

describe('aggregate: scale + merge', () => {
  it('scaleFactor clamps and guards bad yields', () => {
    expect(scaleFactor(4, 2)).toBe(2);
    expect(scaleFactor(1, 0)).toBe(1);
    expect(scaleFactor(0, 4)).toBe(1);
    expect(scaleFactor(100000, 1)).toBe(100);
    expect(scaleFactor(0.001, 10)).toBe(0.05);
    expect(scaleFactor(Number.NaN, 2)).toBe(1);
  });

  it('merges 200 g onion + 1 cup chopped onion + 2 medium onions into one line equal to the sum of the conversions', () => {
    const recipes = [
      { id: 'a', title: 'A', servings: 2, ingredients: [{ name: 'Onion', quantity: '200 g' }] },
      { id: 'b', title: 'B', servings: 2, ingredients: [{ name: 'Onions', quantity: '1 cup chopped' }] },
      { id: 'c', title: 'C', servings: 2, ingredients: [{ name: 'Onion', quantity: '2 medium' }] },
    ];
    const { reqs } = collectRecipeRequirements(recipes, new Map(), defaultEnv);
    const merged = aggregate(reqs);
    expect(merged).toHaveLength(1);
    const expected = ['200 g', '1 cup chopped', '2 medium'].reduce((s, q) => s + (parseRecipeIngredient('Onion', q).grams as number), 0);
    expect(merged[0].gross).toBeCloseTo(expected, 1);
    expect(merged[0].sources.map((s) => s.title).sort()).toEqual(['A', 'B', 'C']);
    expect(merged[0].sources.reduce((s, x) => s + x.qty, 0)).toBeCloseTo(merged[0].gross, 1);
    expect(merged[0].prep).toContain('chopped');
  });

  it('scales to the requested servings (2x servings doubles the quantity)', () => {
    const recipe = { id: 'a', title: 'A', servings: 2, ingredients: [{ name: 'Basmati Rice', quantity: '200 g' }] };
    const base = aggregate(collectRecipeRequirements([recipe], new Map(), defaultEnv).reqs)[0].gross;
    const doubled = aggregate(collectRecipeRequirements([recipe], new Map([['a', 4]]), defaultEnv).reqs)[0].gross;
    expect(doubled).toBeCloseTo(base * 2, 5);
  });

  it('lets a quantified line win over a "to taste" line for the same food', () => {
    const recipes = [
      { id: 'a', title: 'A', servings: 1, ingredients: [{ name: 'Olive oil', quantity: 'for frying' }] },
      { id: 'b', title: 'B', servings: 1, ingredients: [{ name: 'Olive oil', quantity: '2 tbsp' }] },
    ];
    const merged = aggregate(collectRecipeRequirements(recipes, new Map(), defaultEnv).reqs);
    expect(merged).toHaveLength(1);
    expect(merged[0].unquantified).toBe(false);
    expect(merged[0].gross).toBeGreaterThan(0);
  });

  it('reports unparsed lines', () => {
    const { unparsed } = collectRecipeRequirements(
      [{ id: 'a', title: 'A', servings: 1, ingredients: [{ name: 'Unobtainium', quantity: 'xyz' }] }],
      new Map(),
      defaultEnv
    );
    expect(unparsed).toEqual(['xyz Unobtainium']);
  });
});
