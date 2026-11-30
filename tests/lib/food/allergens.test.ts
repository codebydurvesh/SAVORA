import { describe, expect, it } from 'vitest';
import { detectAllergens, parseRecipeIngredient } from '@/lib/food';

const allergensOf = (...ings: string[]) => detectAllergens(ings).allergens;

describe('detectAllergens - catalogue knowledge', () => {
  it('paneer -> milk', () => {
    const r = detectAllergens(['200 g paneer']);
    expect(r.allergens).toEqual(['milk']);
    expect(r.hits[0]).toMatchObject({ allergen: 'milk', ingredient: 'paneer' });
    expect(r.hits[0].reason).toMatch(/paneer/i);
  });

  it.each([
    ['ghee', ['milk']],
    ['whole wheat flour', ['gluten']],
    ['soy sauce', ['gluten', 'soy']],
    ['tahini', ['sesame']],
    ['peanut butter', ['peanuts']],
    ['shrimp', ['crustaceans']],
    ['squid rings', ['molluscs']],
    ['salmon fillet', ['fish']],
    ['celery stalks', ['celery']],
    ['mustard seeds', ['mustard']],
    ['mayonnaise', ['eggs']],
    ['cashews', ['tree_nuts']],
    ['white wine', ['sulphites']],
    ['caesar dressing', ['eggs', 'fish', 'milk']],
  ])('%s -> %j', (name, expected) => {
    expect(allergensOf(name)).toEqual(expected);
  });

  it('returns ids in canonical order and de-duplicates', () => {
    const r = detectAllergens(['2 eggs', '1 cup milk', '1 cup flour', '1 tbsp butter', '100 g cheese']);
    expect(r.allergens).toEqual(['gluten', 'eggs', 'milk']);
    expect(r.hits.filter((h) => h.allergen === 'milk').length).toBeGreaterThanOrEqual(2);
  });
});

describe('detectAllergens - hidden / unknown foods (keyword rules)', () => {
  it('finds allergens in foods the catalogue does not know', () => {
    expect(allergensOf('egg noodles')).toEqual(expect.arrayContaining(['eggs', 'gluten']));
    expect(allergensOf('worcestershire sauce')).toEqual(['fish']);
    expect(allergensOf('prawn crackers')).toEqual(expect.arrayContaining(['crustaceans']));
    expect(allergensOf('hazelnut spread')).toEqual(['tree_nuts']);
    expect(allergensOf('butter chicken sauce')).toEqual(['milk']);
  });

  it('does not flag plant milks, nut butters or non-wheat flours', () => {
    expect(allergensOf('coconut milk')).toEqual([]);
    expect(allergensOf('oat milk')).toEqual(['gluten']);
    expect(allergensOf('almond milk')).toEqual(['tree_nuts']);
    expect(allergensOf('peanut butter')).not.toContain('milk');
    expect(allergensOf('cocoa butter')).toEqual([]);
    expect(allergensOf('rice flour')).toEqual([]);
    expect(allergensOf('chickpea flour')).toEqual([]);
    expect(allergensOf('corn flour')).toEqual([]);
    expect(allergensOf('eggplant')).toEqual([]);
    expect(allergensOf('butter beans')).not.toContain('milk');
    expect(allergensOf('eggless mayonnaise')).not.toContain('eggs');
    expect(allergensOf('gluten free bread')).not.toContain('gluten');
  });

  it('ignores "may contain traces of" cross-contact text', () => {
    expect(allergensOf('dark chocolate (may contain traces of nuts)')).not.toContain('tree_nuts');
    expect(allergensOf('rice crackers may contain traces of sesame')).not.toContain('sesame');
  });

  it('does not treat catalogue spice mixes as animal products', () => {
    expect(allergensOf('chicken masala')).toEqual([]);
    expect(allergensOf('fish masala')).toEqual([]);
  });
});

describe('detectAllergens - ParsedIngredient input and robustness', () => {
  it('accepts parsed ingredients', () => {
    const parsed = [parseRecipeIngredient('Parmesan cheese', '1/2 cup grated'), parseRecipeIngredient('Croutons', '1 cup')];
    expect(detectAllergens(parsed).allergens).toEqual(['gluten', 'milk']);
  });

  it('never throws on garbage', () => {
    expect(detectAllergens([]).allergens).toEqual([]);
    expect(() => detectAllergens(null as never)).not.toThrow();
    expect(() => detectAllergens(['', null as never, 42 as never, {} as never])).not.toThrow();
  });
});
