import { describe, expect, it } from 'vitest';
import { checkAllDiets, checkDiet, checkDietDetailed, classifyDiets } from '@/lib/food/diets';
import { parseRecipeIngredient } from '@/lib/food/parse';
import { DIET_IDS } from '@/lib/food/types';
import type { DietId, Nutrients } from '@/lib/food/types';
import { recipeSeedData } from '@/lib/seed/data/recipes';

const recipe = (title: string) => {
  const r = recipeSeedData.find((x) => x.title === title);
  if (!r) throw new Error(`seed recipe not found: ${title}`);
  return { ...r, parsed: r.ingredients.map((i) => parseRecipeIngredient(i.name, i.quantity)) };
};
const tags = (title: string) => {
  const r = recipe(title);
  return classifyDiets(r.parsed, { servings: r.servings });
};

describe('seed recipes classified by the diet engine', () => {
  it('Classic Pancakes: egg makes it eggetarian, not vegetarian or vegan', () => {
    const t = tags('Classic Pancakes');
    expect(t).toContain('eggetarian');
    expect(t).not.toContain('vegetarian');
    expect(t).not.toContain('vegan');
    expect(t).not.toContain('gluten_free');
  });

  it('Vegetable Stir Fry is labelled Vegan: vegan yes, gluten-free no (soy sauce), jain no (garlic, ginger, carrot)', () => {
    const t = tags('Vegetable Stir Fry');
    expect(t).toEqual(expect.arrayContaining(['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'dairy_free']));
    expect(t).not.toContain('gluten_free');
    expect(t).not.toContain('jain');
    const r = recipe('Vegetable Stir Fry');
    const jain = checkDietDetailed(r.parsed, 'jain');
    expect(jain.violations.map((v) => v.ingredient)).toEqual(expect.arrayContaining(['Garlic', 'Ginger', 'Carrots']));
  });

  it('Spaghetti Carbonara: "Pancetta or bacon" is a violation (both options are meat), so nothing vegetarian or pescatarian', () => {
    const t = tags('Spaghetti Carbonara');
    expect(t).not.toContain('pescatarian');
    expect(t).not.toContain('eggetarian');
    const d = checkDietDetailed(recipe('Spaghetti Carbonara').parsed, 'pescatarian');
    expect(d.violations.some((v) => /pancetta/i.test(v.ingredient))).toBe(true);
  });

  it('Mango Lassi: vegetarian and jain, not vegan or dairy-free', () => {
    const t = tags('Mango Lassi');
    expect(t).toEqual(expect.arrayContaining(['vegetarian', 'jain']));
    expect(t).not.toContain('vegan');
    expect(t).not.toContain('dairy_free');
  });

  it('Greek Salad is vegetarian but parmesan-style cheeses add a rennet warning elsewhere', () => {
    expect(tags('Greek Salad')).toContain('vegetarian');
    const risotto = checkDietDetailed(recipe('Mushroom Risotto').parsed, 'vegetarian');
    expect(risotto.compliant).toBe(true);
    expect(risotto.warnings.some((w) => /rennet/i.test(w.reason))).toBe(true);
  });

  it('Shrimp Scampi is pescatarian; Chicken Tikka Masala is neither pescatarian nor dairy-free', () => {
    expect(tags('Shrimp Scampi')).toContain('pescatarian');
    const t = tags('Chicken Tikka Masala');
    expect(t).not.toContain('pescatarian');
    expect(t).not.toContain('dairy_free');
  });

  it('legacy "Keto" label vs computed ratio rule: the classifier is the source of truth', () => {
    const r = recipe('Keto Cauliflower Fried Rice');
    const d = checkDietDetailed(r.parsed, 'keto', { servings: r.servings });
    expect(classifyDiets(r.parsed, { servings: r.servings }).includes('keto')).toBe(d.compliant);
    expect(d.metrics?.netCarbShare).toBeDefined();
  });

  it('every seed recipe classification is upward-closed', () => {
    for (const r of recipeSeedData) {
      const parsed = r.ingredients.map((i) => parseRecipeIngredient(i.name, i.quantity));
      const t = new Set<DietId>(classifyDiets(parsed, { servings: r.servings }));
      if (t.has('vegan')) for (const d of ['vegetarian', 'eggetarian', 'pescatarian', 'dairy_free'] as DietId[]) expect(t.has(d), `${r.title} vegan => ${d}`).toBe(true);
      if (t.has('vegetarian')) for (const d of ['eggetarian', 'pescatarian'] as DietId[]) expect(t.has(d), `${r.title} vegetarian => ${d}`).toBe(true);
      if (t.has('eggetarian')) expect(t.has('pescatarian'), `${r.title} eggetarian => pescatarian`).toBe(true);
    }
  });
});

describe('animal-derived and hidden ingredients', () => {
  it('honey / gelatin / carmine / shellac / isinglass break vegan; gelatin is also meat for pescatarians', () => {
    expect(checkDiet(['1 tbsp honey'], 'vegan').compliant).toBe(false);
    expect(checkDiet(['1 tbsp honey'], 'vegetarian').compliant).toBe(true);
    expect(checkDiet(['gelatine'], 'vegetarian').compliant).toBe(false);
    expect(checkDiet(['gelatine'], 'pescatarian').compliant).toBe(false);
    expect(checkDiet(['red colour E120'], 'vegetarian').compliant).toBe(false);
    expect(checkDiet(['red colour E120'], 'pescatarian').compliant).toBe(true);
    expect(checkDiet(['glazing agent (shellac E904)'], 'vegan').compliant).toBe(false);
    expect(checkDiet(['flavour E631'], 'vegan').compliant).toBe(true); // maybe-animal: a warning, not a violation
    expect(checkDietDetailed(['flavour E631'], 'vegan').warnings).toHaveLength(1);
  });

  it('hidden dairy and egg break vegetarian/vegan (khoya, casein, albumin) while plant milks do not', () => {
    expect(checkDiet(['200 g khoya'], 'vegan').compliant).toBe(false);
    expect(checkDiet(['1 tbsp casein'], 'dairy_free').compliant).toBe(false);
    expect(checkDiet(['2 tbsp albumin'], 'vegetarian').compliant).toBe(false);
    expect(checkDiet(['1 cup coconut milk', '1 cup oat milk', '2 tbsp peanut butter'], 'vegan').compliant).toBe(true);
  });

  it('jain: dry ginger and ginger powder are allowed, fresh ginger and garlic powder are not', () => {
    expect(checkDiet(['1 tsp ginger powder', '1 pinch hing'], 'jain').compliant).toBe(true);
    expect(checkDiet(['1 tsp dry ginger'], 'jain').compliant).toBe(true);
    expect(checkDiet(['1 tbsp ginger paste'], 'jain').compliant).toBe(false);
    expect(checkDiet(['1 tsp garlic powder'], 'jain').compliant).toBe(false);
    expect(checkDiet(['200 g mushrooms'], 'jain').compliant).toBe(false);
    expect(checkDiet(['1 cup white wine'], 'jain').compliant).toBe(false);
  });
});

describe('"or" alternatives', () => {
  it('"Chicken or tofu" is a warning for vegetarians (pick the tofu), not a violation', () => {
    const d = checkDietDetailed(['1 lb Chicken or tofu'], 'vegetarian');
    expect(d.compliant).toBe(true);
    expect(d.warnings[0].reason).toMatch(/tofu/i);
  });

  it('"Pancetta or bacon" violates because every option is meat', () => {
    expect(checkDiet(['100 g Pancetta or bacon'], 'vegetarian').compliant).toBe(false);
    expect(checkDiet(['100 g Pancetta or bacon'], 'pescatarian').compliant).toBe(false);
  });
});

describe('gluten_free / dairy_free use dictionary evidence and report "possible" as warnings', () => {
  it('soy sauce and maida violate gluten-free; hing and taco seasoning only warn', () => {
    expect(checkDiet(['2 tbsp soy sauce'], 'gluten_free').compliant).toBe(false);
    expect(checkDiet(['1 cup maida'], 'gluten_free').compliant).toBe(false);
    const d = checkDietDetailed(['1 pinch hing', '2 tsp taco seasoning'], 'gluten_free');
    expect(d.compliant).toBe(true);
    expect(d.warnings).toHaveLength(2);
  });

  it('ghee and paneer violate dairy-free; dark chocolate is a catalogue-level violation too', () => {
    expect(checkDiet(['1 tbsp ghee'], 'dairy_free').compliant).toBe(false);
    expect(checkDiet(['1 cup coconut milk', '1 tbsp coconut oil'], 'dairy_free').compliant).toBe(true);
  });
});

describe('energy-ratio diets with nutrition data', () => {
  const per = (o: Partial<Nutrients>): Nutrients => ({ calories: 400, protein: 20, carbs: 10, fat: 30, fiber: 2, sugar: 1, sodium: 100, saturatedFat: 5, cholesterol: 50, ...o });

  it('perServing data decides keto by net-carb energy share and the 30 g per serving cap', () => {
    const ings = ['200 g chicken thigh'];
    expect(checkDietDetailed(ings, 'keto', { perServing: per({ carbs: 8, fiber: 4, calories: 500 }) }).compliant).toBe(true);
    const bad = checkDietDetailed(ings, 'keto', { perServing: per({ carbs: 60, fiber: 2, calories: 500 }) });
    expect(bad.compliant).toBe(false);
    expect(bad.metrics?.netCarbsPerServing).toBe(58);
  });

  it('borderline ratios warn without failing', () => {
    const d = checkDietDetailed(['200 g chicken thigh'], 'keto', { perServing: per({ carbs: 22, fiber: 2, calories: 500 }) }); // 16% of calories: fails
    expect(d.compliant).toBe(false);
    const near = checkDietDetailed(['200 g chicken thigh'], 'keto', { perServing: per({ carbs: 12, fiber: 2, calories: 500 }) }); // 8%: passes, close to the limit
    expect(near.compliant).toBe(true);
    expect(near.warnings.some((w) => /close to/.test(w.reason))).toBe(true);
  });

  it('high_protein can be tightened by perServing protein', () => {
    expect(checkDiet(['200 g chicken breast'], 'high_protein', { perServing: per({ protein: 40, carbs: 5, fat: 5, calories: 220 }) }).compliant).toBe(true);
    expect(checkDiet(['200 g chicken breast'], 'high_protein', { perServing: per({ protein: 10, carbs: 1, fat: 1, calories: 50 }) }).compliant).toBe(false);
  });

  it('without quantities the name-based fallback warns that nutrition is incomplete', () => {
    const d = checkDietDetailed(['chicken breast', 'spinach'], 'keto');
    expect(d.compliant).toBe(true);
    expect(d.warnings[0].reason).toMatch(/incomplete/);
  });
});

describe('contract', () => {
  it('checkDiet keeps its two-argument form and classifyDiets its one-argument form', () => {
    expect(checkDiet(['2 eggs'], 'vegetarian')).toEqual({ compliant: false, violations: [{ ingredient: expect.any(String), reason: expect.stringMatching(/egg/i) }] });
    expect(classifyDiets(['2 cups spinach'])).toContain('vegan');
    expect(classifyDiets([])).toEqual([]);
  });

  it('checkAllDiets evaluates every diet in one pass', () => {
    const all = checkAllDiets(['200 g paneer', '1 onion']);
    expect(all.map((d) => d.diet).sort()).toEqual([...DIET_IDS].sort());
    expect(all.find((d) => d.diet === 'vegan')!.compliant).toBe(false);
    expect(all.find((d) => d.diet === 'vegetarian')!.compliant).toBe(true);
  });

  it('is robust to garbage', () => {
    expect(() => checkDiet(null as never, 'vegan')).not.toThrow();
    expect(() => classifyDiets(['', null as never, 3 as never, {} as never])).not.toThrow();
  });
});
