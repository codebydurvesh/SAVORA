import { describe, expect, it } from 'vitest';
import { checkDiet, detectAllergens, parseRecipeIngredient } from '@/lib/food';
import { recipeSeedData } from '@/lib/seed/data/recipes';
import { GOALS, goalConstraints } from '@/features/substitutions/data/goals';
import { buildConstraints, NO_CONSTRAINTS } from '@/features/substitutions/lib/safety';
import {
  TransformError,
  exhaustiveSearch,
  multipleChoiceKnapsack,
  planTransform,
  setObjective,
  type TransformInput,
  type TransformRecipe,
} from '@/features/substitutions/lib/transform';
import { variantKey, variantTitle } from '@/features/substitutions/lib/variants';
import type { GoalId } from '@/features/substitutions/types';
import type { ScoredCandidate } from '@/features/substitutions/lib/ranking';

const pancakes: TransformRecipe = {
  id: 'pancakes',
  title: 'Classic Pancakes',
  servings: 4,
  category: 'Breakfast',
  ingredients: [
    { name: 'All-purpose flour', quantity: '2 cups' },
    { name: 'Milk', quantity: '1.5 cups' },
    { name: 'Eggs', quantity: '2 large' },
    { name: 'Sugar', quantity: '3 tbsp' },
    { name: 'Baking powder', quantity: '2 tsp' },
    { name: 'Butter', quantity: '4 tbsp melted' },
  ],
  steps: [
    { stepNumber: 1, instruction: 'Mix flour, sugar, baking powder, and salt in a large bowl.' },
    { stepNumber: 2, instruction: 'In another bowl, whisk together milk, eggs, and melted butter.' },
    { stepNumber: 3, instruction: 'Cook until bubbles form on the surface, then flip.' },
  ],
};

const run = (recipe: TransformRecipe, goals: GoalId[], extra: Partial<TransformInput> = {}) =>
  planTransform({ recipe, goals, picks: [], constraints: NO_CONSTRAINTS, pantry: null, community: null, ...extra });

describe('planTransform: hard goals', () => {
  it('vegan pancakes: every animal ingredient is swapped, allergens drop, steps are rewritten', () => {
    const { dto, newSteps } = run(pancakes, ['vegan']);
    expect(dto.status).toBe('complete');
    expect(dto.swaps.map((s) => s.index).sort()).toEqual([1, 2, 5]);
    expect(dto.unresolved).toEqual([]);
    expect(dto.after.allergens).not.toContain('eggs');
    expect(dto.after.allergens).not.toContain('milk');
    expect(dto.after.dietTags).toContain('vegan');
    expect(checkDiet(dto.newIngredients.map((i) => parseRecipeIngredient(i.name, i.quantity)), 'vegan').compliant).toBe(true);
    expect(dto.newIngredients[0]).toEqual({ name: 'All-purpose flour', quantity: '2 cups' }); // untouched rows are untouched
    const text = newSteps.map((s) => s.instruction).join(' ');
    expect(text.toLowerCase()).not.toContain('eggs');
    expect(dto.steps.rewritten).toBeGreaterThanOrEqual(3);
    expect(dto.objective.algorithm).toBe('exhaustive-topk');
    expect(dto.objective.evaluated).toBeGreaterThan(1);
    // every swap lists other safe options for the UI dropdown
    for (const s of dto.swaps) expect(s.alternatives.length).toBeGreaterThan(0);
  });

  it('counted egg swap uses the explicit per-unit conversion and writes real ingredients (not "flax egg")', () => {
    const { dto } = run(pancakes, ['vegan'], { picks: [{ index: 2, substituteId: 'flax-egg' }] });
    const egg = dto.swaps.find((s) => s.index === 2)!;
    expect(egg.reason).toBe('pick');
    expect(egg.substitute.qty).toBe('2 tbsp ground flaxseed + 6 tbsp water');
    expect(dto.newIngredients[2]).toEqual({ name: 'Ground flaxseed', quantity: '2 tbsp (+ 6 tbsp water)' });
    expect(dto.steps.added[0]).toMatch(/^Prepare the ground flaxseed: Whisk 2 tbsp ground flaxseed with 6 tbsp water/);
    expect(dto.after.allergens).not.toContain('eggs');
  });

  it('gluten-free changes only the flour; dairy-free and egg-free target their own ingredients', () => {
    expect(run(pancakes, ['gluten_free']).dto.swaps.map((s) => s.index)).toEqual([0]);
    expect(run(pancakes, ['dairy_free']).dto.swaps.map((s) => s.index).sort()).toEqual([1, 5]);
    expect(run(pancakes, ['egg_free']).dto.swaps.map((s) => s.index)).toEqual([2]);
  });

  it('combined goals intersect the constraints: vegan + nut-free never picks a nut product', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Almond milk', quantity: '1 cup' }, { name: 'Heavy cream', quantity: '1/2 cup' }, { name: 'Butter', quantity: '2 tbsp' }] };
    const { dto } = run(recipe, ['vegan', 'nut_free']);
    expect(dto.status).toBe('complete');
    for (const s of dto.swaps) {
      expect(['cashew-cream', 'almond-milk', 'almond-butter']).not.toContain(s.substitute.id);
      for (const a of s.alternatives) expect(['cashew-cream', 'almond-milk']).not.toContain(a.id);
    }
    expect(dto.after.allergens).not.toContain('tree_nuts');
    expect(dto.after.allergens).not.toContain('milk');
  });

  it("the user's own restrictions are always applied on top of the goal (peanut allergy + vegan)", () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Chicken breast', quantity: '500g' }] };
    const { dto } = run(recipe, ['vegan'], { constraints: buildConstraints({ allergens: ['soy'] }) });
    const s = dto.swaps[0];
    const soy = ['tofu', 'soy-chunks', 'tempeh', 'plant-mince', 'silken-tofu', 'soy-milk', 'miso'];
    expect(soy).not.toContain(s.substitute.id);
    for (const a of s.alternatives) expect(soy).not.toContain(a.id);
  });

  it('"Chicken or tofu" under vegan just keeps the recipe\'s own alternative', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Chicken or tofu', quantity: '500g cubed' }] };
    const { dto } = run(recipe, ['vegan']);
    expect(dto.swaps).toHaveLength(1);
    expect(dto.swaps[0]).toMatchObject({ reason: 'alternative', original: { name: 'Chicken or tofu' } });
    expect(dto.newIngredients[0]).toEqual({ name: 'Tofu', quantity: '500g cubed' });
  });

  it('reports ingredients that have no safe substitute instead of guessing (partial)', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Parmesan cheese', quantity: '1 cup' }, { name: 'Flour', quantity: '1 cup' }] };
    const blocked = buildConstraints({ disliked: ['nutritional yeast', 'vegan cheese'] });
    const { dto } = run(recipe, ['vegan'], { constraints: blocked });
    expect(dto.status).toBe('partial');
    expect(dto.unresolved).toHaveLength(1);
    expect(dto.unresolved[0]).toMatchObject({ index: 0, name: 'Parmesan cheese' });
    expect(dto.newIngredients[0]).toEqual({ name: 'Parmesan cheese', quantity: '1 cup' });
  });

  it('flags unknown vegan offenders it cannot swap (not in the graph)', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Dragonfruit sorbet', quantity: '1 cup' }, { name: 'Honeycomb', quantity: '1 piece' }] };
    const { dto } = run(recipe, ['vegan']);
    expect(Array.isArray(dto.unverified)).toBe(true);
    expect(dto.swaps.length + dto.unresolved.length + dto.unverified.length).toBeGreaterThan(0);
  });

  it('an already compliant recipe is "unchanged" with a note', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Rice', quantity: '1 cup' }, { name: 'Tofu', quantity: '200g' }] };
    const { dto } = run(recipe, ['vegan']);
    expect(dto.status).toBe('unchanged');
    expect(dto.swaps).toEqual([]);
    expect(dto.notes.join(' ')).toMatch(/already/i);
  });
});

describe('planTransform: picks', () => {
  it('a pick overrides the best match and alternatives exclude the chosen one', () => {
    const { dto } = run(pancakes, [], { picks: [{ index: 5, substituteId: 'coconut-oil' }] });
    expect(dto.swaps).toHaveLength(1);
    expect(dto.swaps[0]).toMatchObject({ index: 5, reason: 'pick', substitute: { id: 'coconut-oil' } });
    expect(dto.swaps[0].alternatives.some((a) => a.id === 'coconut-oil')).toBe(false);
    expect(dto.newIngredients[5].name).toBe('Coconut oil');
  });

  it('rejects an unsafe pick, an unknown substitute and a bad index with a 400', () => {
    expect(() => run(pancakes, ['vegan'], { picks: [{ index: 5, substituteId: 'ghee' }] })).toThrow(TransformError);
    expect(() => run(pancakes, [], { picks: [{ index: 5, substituteId: 'ghee' }], constraints: buildConstraints({ allergens: ['milk'] }) })).toThrow(/not safe/);
    expect(() => run(pancakes, [], { picks: [{ index: 5, substituteId: 'unicorn-tears' }] })).toThrow(/not a known substitute/);
    expect(() => run(pancakes, [], { picks: [{ index: 99, substituteId: 'ghee' }] })).toThrow(/Unknown ingredient/);
    try {
      run(pancakes, [], { picks: [{ index: 99, substituteId: 'ghee' }] });
    } catch (e) {
      expect((e as TransformError).status).toBe(400);
    }
  });
});

describe('planTransform: lower calorie (multiple-choice knapsack)', () => {
  it('lowers calories with few, low-impact swaps and respects the flavour budget', () => {
    const { dto } = run(pancakes, ['lower_calorie']);
    expect(dto.objective.algorithm).toBe('mc-knapsack');
    expect(dto.status).toBe('complete');
    expect(dto.after.perServing.calories).toBeLessThan(dto.before.perServing.calories);
    expect(dto.delta.calories).toBeLessThan(0);
    const impact = dto.swaps.reduce((a, s) => a + 1 + s.flavourImpact, 0);
    expect(impact).toBeLessThanOrEqual(6);
    for (const s of dto.swaps) {
      expect(s.reason).toBe('calorie');
      expect(s.flavourImpact).toBeLessThanOrEqual(2);
    }
  });

  it('a recipe with nothing worth lightening is "unchanged"', () => {
    const recipe: TransformRecipe = { ...pancakes, ingredients: [{ name: 'Salt', quantity: '1 tsp' }, { name: 'Black pepper', quantity: '1 tsp' }] };
    expect(run(recipe, ['lower_calorie']).dto.status).toBe('unchanged');
  });
});

describe('all 18 seed recipes can be made vegan without errors', () => {
  it.each(recipeSeedData.map((r) => [r.title, r] as const))('%s', (_title, r) => {
    const recipe: TransformRecipe = {
      id: r.title,
      title: r.title,
      servings: r.servings,
      category: r.category,
      ingredients: r.ingredients,
      steps: r.steps,
    };
    const { dto } = run(recipe, ['vegan']);
    expect(['complete', 'partial', 'unchanged']).toContain(dto.status);
    // every ingredient is either swapped, compliant, or reported - never silently left animal-derived
    const swapped = new Set(dto.swaps.map((s) => s.index));
    const reported = new Set([...dto.unresolved.map((u) => u.index)]);
    dto.newIngredients.forEach((ing, i) => {
      if (swapped.has(i) || reported.has(i)) return;
      const ok = checkDiet([parseRecipeIngredient(ing.name, ing.quantity)], 'vegan').compliant;
      if (!ok) {
        // allowed only when the knowledge base cannot judge the row (listed as unverified) - otherwise it is a bug
        expect(dto.unverified, `${r.title}: "${ing.name}" left non-vegan`).toContain(recipe.ingredients[i].name);
      }
    });
    if (dto.status === 'complete') expect(detectAllergens(dto.newIngredients.map((i) => parseRecipeIngredient(i.name, i.quantity))).allergens).not.toContain('eggs');
  });
});

describe('optimisers vs brute force', () => {
  const mulberry = (a: number) => () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const fake = (id: string, score: number, flavour: number, cost: number): ScoredCandidate =>
    ({ cand: { node: { id }, flavour }, score, costDelta: { amount: cost, pct: 0 } }) as unknown as ScoredCandidate;

  it('exhaustiveSearch finds the same optimum as an independent brute force over random instances', () => {
    const rnd = mulberry(7);
    for (let trial = 0; trial < 30; trial++) {
      const rows = 1 + Math.floor(rnd() * 4);
      const options = Array.from({ length: rows }, () =>
        Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => fake(`s${Math.floor(rnd() * 4)}`, Math.floor(rnd() * 100), Math.floor(rnd() * 4), Math.floor(rnd() * 40) - 10))
      );
      const found = exhaustiveSearch(options, 100);
      let best = -Infinity;
      const walk = (i: number, cur: ScoredCandidate[]) => {
        if (i === options.length) {
          best = Math.max(best, setObjective(cur.map((o) => ({ score: o.score, flavour: o.cand.flavour, id: o.cand.node.id, costAmount: o.costDelta!.amount })), 100));
          return;
        }
        options[i].forEach((o) => walk(i + 1, [...cur, o]));
      };
      walk(0, []);
      expect(found.value).toBeCloseTo(best, 9);
      expect(found.evaluated).toBe(options.reduce((a, o) => a * o.length, 1));
    }
  });

  it('the set objective rewards reusing one substitute and punishes flavour overload and cost', () => {
    const base = [{ score: 80, flavour: 1, id: 'a', costAmount: 0 }, { score: 80, flavour: 1, id: 'b', costAmount: 0 }];
    const reuse = [{ score: 80, flavour: 1, id: 'a', costAmount: 0 }, { score: 80, flavour: 1, id: 'a', costAmount: 0 }];
    expect(setObjective(reuse, 100)).toBeGreaterThan(setObjective(base, 100));
    expect(setObjective(base.map((p) => ({ ...p, flavour: 3 })), 100)).toBeLessThan(setObjective(base, 100));
    expect(setObjective(base.map((p) => ({ ...p, costAmount: 50 })), 100)).toBeLessThan(setObjective(base, 100));
  });

  it('multipleChoiceKnapsack equals brute force and respects capacity', () => {
    const rnd = mulberry(11);
    for (let trial = 0; trial < 40; trial++) {
      const rows = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () =>
        Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ weight: 1 + Math.floor(rnd() * 4), value: Math.floor(rnd() * 100) }))
      );
      const cap = Math.floor(rnd() * 8);
      const res = multipleChoiceKnapsack(rows, cap);
      let best = 0;
      const walk = (i: number, w: number, v: number) => {
        if (w > cap) return;
        if (i === rows.length) return void (best = Math.max(best, v));
        walk(i + 1, w, v);
        rows[i].forEach((o) => walk(i + 1, w + o.weight, v + o.value));
      };
      walk(0, 0, 0);
      expect(res.value).toBe(best);
      const used = res.choice.reduce((a, k, i) => a + (k >= 0 ? rows[i][k].weight : 0), 0);
      expect(used).toBeLessThanOrEqual(cap);
      expect(res.choice.reduce((a, k, i) => a + (k >= 0 ? rows[i][k].value : 0), 0)).toBe(res.value);
    }
  });
});

describe('goal table and variant helpers', () => {
  it('goalConstraints unions allergens and diets', () => {
    expect(goalConstraints(['vegan', 'nut_free', 'gluten_free'])).toEqual({
      allergens: ['tree_nuts', 'peanuts', 'gluten'],
      diets: ['vegan', 'gluten_free'],
    });
    expect(goalConstraints(['lower_calorie'])).toEqual({ allergens: [], diets: [] });
    expect(GOALS.vegan.objective).toBe('hard');
    expect(GOALS.lower_calorie.objective).toBe('knapsack');
  });

  it('variantKey is stable and order-independent; variantTitle never exceeds 100 characters', () => {
    const k1 = variantKey('r1', ['vegan', 'nut_free'], [{ index: 2, substituteId: 'a' }, { index: 1, substituteId: 'b' }]);
    const k2 = variantKey('r1', ['nut_free', 'vegan'], [{ index: 1, substituteId: 'b' }, { index: 2, substituteId: 'a' }]);
    expect(k1).toBe(k2);
    expect(k1).toHaveLength(12);
    expect(variantKey('r2', ['vegan'], [])).not.toBe(variantKey('r1', ['vegan'], []));
    expect(variantTitle('Pancakes', 'Vegan')).toBe('Pancakes (Vegan)');
    expect(variantTitle('x'.repeat(200), 'Vegan, Nut-free').length).toBeLessThanOrEqual(100);
  });
});
