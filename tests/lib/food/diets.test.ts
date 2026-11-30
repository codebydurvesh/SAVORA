import { describe, expect, it } from 'vitest';
import { checkDiet, classifyDiets, parseRecipeIngredient, type DietId } from '@/lib/food';

const ok = (diet: DietId, ...ings: string[]) => checkDiet(ings, diet).compliant;
const why = (diet: DietId, ...ings: string[]) => checkDiet(ings, diet).violations;

describe('vegetarian / eggetarian / pescatarian / vegan', () => {
  it('vegetarian accepts dairy and honey but rejects meat, fish and EGG', () => {
    expect(ok('vegetarian', '200 g paneer', '1 tbsp ghee', '1 tbsp honey', '1 cup milk')).toBe(true);
    expect(ok('vegetarian', '2 eggs')).toBe(false);
    expect(ok('vegetarian', '200 g chicken breast')).toBe(false);
    expect(ok('vegetarian', '1 tbsp fish sauce')).toBe(false);
    expect(ok('vegetarian', '2 tbsp caesar dressing')).toBe(false); // anchovy + egg
    expect(why('vegetarian', '2 eggs')[0]).toMatchObject({ ingredient: 'eggs' });
    expect(why('vegetarian', '2 eggs')[0].reason).toMatch(/egg/i);
  });

  it('eggetarian = vegetarian + eggs', () => {
    expect(ok('eggetarian', '2 eggs', '1 cup milk')).toBe(true);
    expect(ok('eggetarian', '2 eggs', '200 g mutton')).toBe(false);
    expect(ok('eggetarian', '1 tbsp fish sauce')).toBe(false);
  });

  it('pescatarian allows fish, eggs and dairy but not meat/poultry', () => {
    expect(ok('pescatarian', '200 g salmon', '2 eggs', '50 g cheese')).toBe(true);
    expect(ok('pescatarian', '100 g bacon')).toBe(false);
    expect(ok('pescatarian', '200 g chicken breast')).toBe(false);
  });

  it('vegan rejects every animal product and explains why', () => {
    expect(ok('vegan', '200 g tofu', '1 cup rice', '2 tbsp soy sauce', '1 tbsp olive oil')).toBe(true);
    const v = why('vegan', '200 g paneer', '1 tbsp honey', '2 tbsp butter', '2 eggs', '1 cup coconut milk');
    expect(v.map((x) => x.ingredient)).toEqual(['paneer', 'honey', 'butter', 'eggs']); // coconut milk is fine
    expect(v[1].reason).toMatch(/honey/);
    expect(ok('vegan', '1 cup almond milk', '1 cup peanut butter', '1 tbsp cocoa butter')).toBe(true);
  });

  it('catches animal words in foods the catalogue does not know', () => {
    expect(ok('vegetarian', '1 cup chicken sausage')).toBe(false);
    expect(ok('vegan', '2 tbsp cheese spread')).toBe(false);
    expect(ok('vegan', '1 tbsp vegan butter')).toBe(true);
  });

  it('does not mistake spice mixes for meat', () => {
    expect(ok('vegan', '2 tsp chicken masala', '1 tsp garam masala')).toBe(true);
  });
});

describe('jain', () => {
  it('rejects root vegetables, alliums, mushrooms and animal products', () => {
    expect(ok('jain', '2 onions')).toBe(false);
    expect(ok('jain', '4 cloves garlic')).toBe(false);
    expect(ok('jain', '2 potatoes')).toBe(false);
    expect(ok('jain', '1 tbsp ginger')).toBe(false);
    expect(ok('jain', '1 carrot')).toBe(false);
    expect(ok('jain', '200 g mushrooms')).toBe(false);
    expect(ok('jain', '2 eggs')).toBe(false);
    expect(ok('jain', '1 tbsp honey')).toBe(false);
    expect(why('jain', '2 potatoes')[0].reason).toMatch(/root/i);
  });

  it('accepts dairy and above-ground vegetables, and uses hing instead of onion/garlic', () => {
    expect(ok('jain', '200 g paneer', '2 tomatoes', '1 cup spinach', '1 pinch hing', '1 tbsp ghee')).toBe(true);
  });

  it('flags root vegetables in unknown foods by keyword', () => {
    expect(ok('jain', '1 cup onion rings batter')).toBe(false);
  });
});

describe('gluten_free / dairy_free / paleo', () => {
  it('gluten_free', () => {
    expect(ok('gluten_free', '1 cup rice', '1 cup besan', '2 tbsp rice flour')).toBe(true);
    expect(ok('gluten_free', '2 cups atta')).toBe(false);
    expect(ok('gluten_free', '2 tbsp soy sauce')).toBe(false);
    expect(why('gluten_free', '400 g spaghetti')[0].ingredient).toBe('spaghetti');
  });

  it('dairy_free', () => {
    expect(ok('dairy_free', '1 cup coconut milk', '1 cup almond milk', '2 tbsp olive oil')).toBe(true);
    expect(ok('dairy_free', '1 tbsp ghee')).toBe(false);
    expect(ok('dairy_free', '200 g paneer')).toBe(false);
  });

  it('paleo', () => {
    expect(ok('paleo', '200 g chicken breast', '2 cups spinach', '1 tbsp olive oil', '2 eggs', '1 tbsp honey')).toBe(true);
    expect(ok('paleo', '1 cup rice')).toBe(false);
    expect(ok('paleo', '1 cup chickpeas')).toBe(false);
    expect(ok('paleo', '1 cup milk')).toBe(false);
    expect(ok('paleo', '2 tbsp sugar')).toBe(false);
  });
});

describe('energy-ratio diets: keto / low_carb / high_protein', () => {
  const keto = ['200 g chicken thigh', '100 g spinach', '2 tbsp olive oil', '50 g butter', '2 eggs'];
  const carby = ['2 cups all-purpose flour', '1 cup sugar', '1 cup rice'];

  it('keto: net carbs <= 10% of calories', () => {
    expect(ok('keto', ...keto)).toBe(true);
    expect(ok('keto', ...carby)).toBe(false);
    const v = why('keto', ...carby);
    expect(v[0].reason).toMatch(/net carbs/i);
  });

  it('low_carb is more lenient than keto', () => {
    const mixed = ['200 g chicken breast', '1/2 cup cooked rice', '1 tbsp olive oil', '100 g broccoli'];
    expect(ok('low_carb', ...mixed)).toBe(true);
    expect(ok('keto', ...mixed)).toBe(false);
    expect(ok('low_carb', ...carby)).toBe(false);
  });

  it('high_protein: protein >= 25% of calories', () => {
    expect(ok('high_protein', '200 g chicken breast', '100 g spinach')).toBe(true);
    expect(ok('high_protein', '200 g paneer', '2 cups rice')).toBe(false);
    expect(ok('high_protein', ...carby)).toBe(false);
    expect(ok('high_protein', '100 g soya chunks', '1 tsp salt')).toBe(true);
  });

  it('works without servings; servings only tighten the rules, never loosen them', () => {
    expect(checkDiet(keto, 'keto').compliant).toBe(true);
    expect(checkDiet(keto, 'keto', { servings: 2 }).compliant).toBe(true);
    // 19% of calories from protein fails the ratio with or without servings (servings never LOOSENS a rule)
    expect(checkDiet(['100 g chicken breast', '1 cup rice'], 'high_protein').compliant).toBe(false);
    expect(checkDiet(['100 g chicken breast', '1 cup rice'], 'high_protein', { servings: 1 }).compliant).toBe(false);
    // ...but it can tighten: 11 g of protein over 4 servings is not 'high protein' even at a high ratio
    expect(checkDiet(['50 g chicken breast'], 'high_protein').compliant).toBe(true);
    expect(checkDiet(['50 g chicken breast'], 'high_protein', { servings: 4 }).compliant).toBe(false);
    expect(checkDiet(['200 g chicken breast'], 'high_protein', { servings: 2 }).compliant).toBe(true);
  });

  it('falls back to a name-based heuristic when quantities are missing', () => {
    expect(checkDiet(['chicken breast', 'spinach', 'olive oil'], 'keto').compliant).toBe(true);
    expect(checkDiet(['rice', 'chicken breast'], 'keto').compliant).toBe(false);
    expect(checkDiet(['chicken breast', 'rice'], 'high_protein').compliant).toBe(true);
    expect(checkDiet(['rice'], 'high_protein').compliant).toBe(false);
  });

  it('empty ingredient lists cannot be keto/high-protein', () => {
    expect(checkDiet([], 'keto').compliant).toBe(false);
  });
});

describe('classifyDiets', () => {
  it('is upward-closed: vegan => vegetarian, eggetarian, pescatarian, dairy_free', () => {
    const tags = classifyDiets(['2 cups spinach', '1 cup rice', '1 tbsp olive oil', '1 tsp turmeric']);
    for (const t of ['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'dairy_free', 'gluten_free', 'jain'] as DietId[]) {
      expect(tags, t).toContain(t);
    }
  });

  it('classifies paneer + onion as vegetarian but not vegan / dairy_free / jain', () => {
    const tags = classifyDiets(['200 g paneer', '1 onion', '2 tomatoes']);
    expect(tags).toEqual(expect.arrayContaining(['vegetarian', 'eggetarian', 'pescatarian']));
    expect(tags).not.toContain('vegan');
    expect(tags).not.toContain('dairy_free');
    expect(tags).not.toContain('jain');
  });

  it('an egg recipe is eggetarian but not vegetarian; a chicken recipe is neither', () => {
    const egg = classifyDiets(['3 eggs', '1 tbsp butter']);
    expect(egg).toContain('eggetarian');
    expect(egg).not.toContain('vegetarian');
    const chicken = classifyDiets(['500 g chicken breast', '1 tbsp olive oil']);
    expect(chicken).not.toContain('eggetarian');
    expect(chicken).not.toContain('pescatarian');
    expect(chicken).toContain('keto');
    expect(chicken).toContain('high_protein');
  });

  it('accepts parsed ingredients and the servings option; empty list -> []', () => {
    const parsed = [parseRecipeIngredient('Chicken breast', '500g'), parseRecipeIngredient('Olive oil', '1 tbsp')];
    expect(classifyDiets(parsed, { servings: 4 })).toContain('high_protein');
    expect(classifyDiets([])).toEqual([]);
  });

  it('treats an unknown diet id as compliant', () => {
    expect(checkDiet(['2 eggs'], 'nonsense' as DietId).compliant).toBe(true);
  });
});
