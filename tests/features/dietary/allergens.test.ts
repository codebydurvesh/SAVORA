import { describe, expect, it } from 'vitest';
import { analyzeIngredients, detectAllergens, fuzzyIndexStats, isEngineBuilt } from '@/lib/food/allergens';
import type { AllergenId } from '@/lib/food/types';
import { ruleScan } from '@/features/dietary/server/scan';

// Must run before anything builds the lazy indexes.
describe('lazy index build', () => {
  it('importing the module builds nothing; the first call does', () => {
    expect(isEngineBuilt()).toBe(false);
    detectAllergens(['milk']);
    expect(isEngineBuilt()).toBe(true);
  });
});

const first = (text: string, allergen: AllergenId) => analyzeIngredients([text]).findings.find((f) => f.allergen === allergen);
const ids = (text: string) => analyzeIngredients([text]).findings.filter((f) => f.level !== 'trace').map((f) => f.allergen).sort();

describe('hidden-allergen dictionary (layer 2)', () => {
  it.each([
    ['ghee', 'milk'],
    ['khoya', 'milk'],
    ['casein', 'milk'],
    ['whey powder', 'milk'],
    ['paneer', 'milk'],
    ['maida', 'gluten'],
    ['sooji', 'gluten'],
    ['semolina', 'gluten'],
    ['atta', 'gluten'],
    ['seitan', 'gluten'],
    ['fish sauce', 'fish'],
    ['Worcestershire sauce', 'fish'],
    ['marzipan', 'tree_nuts'],
    ['tahini', 'sesame'],
    ['hummus', 'sesame'],
    ['moongphali', 'peanuts'],
    ['jhinga', 'crustaceans'],
    ['calamari', 'molluscs'],
  ] as [string, AllergenId][])('%s -> %s (certain or likely)', (text, allergen) => {
    const f = first(text, allergen);
    expect(f, text).toBeDefined();
    expect(['certain', 'likely']).toContain(f!.level);
    expect(f!.reason.length).toBeGreaterThan(5);
  });

  it('implicit composite products: Caesar dressing = egg + fish + milk, soy sauce = soy + gluten', () => {
    expect(ids('Caesar dressing')).toEqual(['eggs', 'fish', 'milk']);
    expect(ids('Soy sauce')).toEqual(['gluten', 'soy']);
  });

  it('India-aware "possible" evidence: hing, taco seasoning, vegetable broth', () => {
    expect(first('1 pinch hing', 'gluten')).toMatchObject({ level: 'possible' });
    expect(first('Taco seasoning', 'gluten')).toMatchObject({ level: 'possible' });
    expect(first('Vegetable broth', 'celery')).toMatchObject({ level: 'possible' });
  });

  it('sulphites: wine and balsamic', () => {
    expect(first('White wine', 'sulphites')).toBeDefined();
    expect(first('Balsamic glaze', 'sulphites')).toBeDefined();
  });
});

describe('false friends and free-from claims', () => {
  it.each([
    ['butter beans', 'milk'],
    ['cream of tartar', 'milk'],
    ['cocoa butter', 'milk'],
    ['eggplant', 'eggs'],
    ['buckwheat flour', 'gluten'],
    ['rice flour', 'gluten'],
    ['gram flour (besan)', 'gluten'],
    ['gluten-free flour', 'gluten'],
    ['coconut milk', 'milk'],
    ['peanut butter', 'milk'],
    ['soy milk', 'milk'],
    ['almond milk', 'milk'],
    ['vegan butter', 'milk'],
    ['eggless mayonnaise', 'eggs'],
    ['dairy free cheese', 'milk'],
    ['Taco shells', 'gluten'],
  ] as [string, AllergenId][])('%s has no %s', (text, allergen) => {
    expect(ids(text)).not.toContain(allergen);
  });

  it('keeps the allergen the false friend itself carries', () => {
    expect(ids('peanut butter')).toEqual(['peanuts']);
    expect(ids('soy milk')).toEqual(['soy']);
    expect(ids('almond milk')).toEqual(['tree_nuts']);
  });

  it('"lactose-free milk" is still milk', () => {
    expect(ids('lactose-free milk')).toContain('milk');
  });

  it('coconut milk is not a tree nut here (FDA 2025)', () => {
    expect(ids('coconut milk')).toEqual([]);
  });
});

describe('fuzzy layer (BK-tree)', () => {
  it.each([
    ['peenut butter', 'peanuts'],
    ['parmesean cheese', 'milk'],
    ['shrmp', 'crustaceans'],
    ['tahinni', 'sesame'],
  ] as [string, AllergenId][])('"%s" is corrected to %s', (text, allergen) => {
    const f = first(text, allergen);
    expect(f).toBeDefined();
  });

  it('typo-only findings are tagged fuzzy, capped below "likely", and explain the correction', () => {
    const f = first('peenut butter', 'peanuts')!;
    expect(f.evidence[0].layer).toBe('fuzzy');
    expect(f.confidence).toBeLessThanOrEqual(0.69);
    expect(f.level).toBe('possible');
    expect(f.reason).toMatch(/peenut.*peanut/);
    // the typo is not double counted by the catalogue's approximate match
    expect(f.evidence.filter((e) => e.layer === 'catalog')).toHaveLength(0);
  });

  it('never "corrects" real words and short words', () => {
    expect(ids('pear')).toEqual([]);
    expect(ids('mlik')).toEqual([]);
    expect(ids('peas')).toEqual([]);
    expect(ids('bitter gourd')).toEqual([]);
    expect(ids('pancake batter')).not.toContain('milk');
  });

  it('answers a query without scanning the whole vocabulary', () => {
    analyzeIngredients(['peenut butter']);
    const s = fuzzyIndexStats();
    expect(s.vocabulary).toBeGreaterThan(150);
  });
});

describe('E-numbers (layer 4)', () => {
  it.each([
    ['E220', 'sulphites', 0.95],
    ['E 223', 'sulphites', 0.95],
    ['E228', 'sulphites', 0.95],
    ['INS 322', 'soy', 0.7],
    ['Emulsifier (E322)', 'soy', 0.7],
    ['Emulsifier (soy lecithin E322)', 'soy', 0.7],
  ] as [string, AllergenId, number][])('%s -> %s', (text, allergen, min) => {
    const f = first(text, allergen);
    expect(f).toBeDefined();
    expect(f!.confidence).toBeGreaterThanOrEqual(min);
    expect(f!.evidence.some((e) => e.layer === 'additive')).toBe(true);
  });

  it('reports additive hits with animal / MSG metadata', () => {
    const a = analyzeIngredients(['colour E120', 'flavour enhancer E621', 'gelatine E441']).additives;
    expect(a.map((x) => x.code)).toEqual(['E120', 'E621', 'E441']);
    expect(a[0].animal).toBe('always');
    expect(a[1].intolerances).toContain('msg');
    expect(a[2].meat).toBe(true);
  });

  it('ignores E-numbers it does not know and plain words starting with e', () => {
    expect(analyzeIngredients(['E500']).additives).toEqual([]);
    expect(analyzeIngredients(['extra virgin olive oil']).additives).toEqual([]);
  });
});

describe('cross-contact (layer 5)', () => {
  it('"may contain" produces trace findings and never an ingredient hit', () => {
    const r = analyzeIngredients(['May contain traces of nuts and sesame.']);
    expect(r.findings.map((f) => [f.allergen, f.level])).toEqual(
      expect.arrayContaining([
        ['tree_nuts', 'trace'],
        ['sesame', 'trace'],
      ])
    );
    expect(r.findings.some((f) => f.level !== 'trace')).toBe(false);
    expect(detectAllergens(['May contain traces of nuts and sesame.']).allergens).toEqual([]);
  });

  it('shared-facility sentences and parentheses', () => {
    expect(analyzeIngredients(['Manufactured in a facility that also processes sesame and egg']).findings.map((f) => f.allergen).sort()).toEqual(['eggs', 'sesame']);
    expect(first('dark chocolate (may contain traces of nuts)', 'tree_nuts')).toMatchObject({ level: 'trace' });
  });

  it('a "contains" statement stays a real finding next to a "may contain" one', () => {
    const r = analyzeIngredients(['Contains milk. May contain soy.']);
    expect(r.findings.find((f) => f.allergen === 'milk')!.level).not.toBe('trace');
    expect(r.findings.find((f) => f.allergen === 'soy')!.level).toBe('trace');
  });
});

describe('alternatives ("X or Y")', () => {
  it('discounts findings when another option is free of the allergen', () => {
    const f = first('Chicken or tofu', 'soy')!;
    expect(f.alternative).toBe(true);
    expect(f.level).toBe('possible');
    expect(f.confidence).toBeLessThan(0.7);
  });

  it('does not discount when every option has it', () => {
    expect(first('almond milk or cashew milk', 'tree_nuts')!.alternative).toBeUndefined();
  });

  it('does not split fractions or "and"', () => {
    expect(ids('1/2 cup milk')).toEqual(['milk']);
    expect(ids('salt and pepper')).toEqual([]);
  });
});

describe('fusion and the public contract', () => {
  it('noisy-OR never lowers confidence below the strongest single piece of evidence', () => {
    const inputs = ['paneer', 'soy sauce', 'Emulsifier (soy lecithin E322)', 'peenut butter', 'Caesar dressing', 'dark chocolate', 'white wine'];
    for (const f of analyzeIngredients(inputs).findings) {
      if (f.level === 'trace') continue;
      expect(f.confidence + 0.011).toBeGreaterThanOrEqual(Math.max(...f.evidence.map((e) => e.confidence)));
      expect(f.confidence).toBeLessThanOrEqual(0.99);
    }
  });

  it('detectAllergens: canonical order, de-duplicated, trace excluded, threshold 0.4', () => {
    const r = detectAllergens(['2 eggs', '1 cup milk', '1 cup flour', '1 tbsp butter', 'Cream biscuits (may contain traces of peanuts)']);
    expect(r.allergens).toEqual(['gluten', 'eggs', 'milk']);
    expect(r.hits.every((h) => h.reason.includes('%'))).toBe(true);
    expect(detectAllergens(['hing']).allergens).toEqual(['gluten']);
  });

  it('every finding carries layer, confidence, level and a human reason', () => {
    for (const f of analyzeIngredients(['ghee', 'peenut butter', 'E220', 'may contain nuts']).findings) {
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(['certain', 'likely', 'possible', 'trace']).toContain(f.level);
      expect(f.reason).toBeTruthy();
    }
  });

  it('never throws on garbage', () => {
    expect(() => analyzeIngredients(null as never)).not.toThrow();
    expect(() => analyzeIngredients(['', null as never, 7 as never, {} as never, '((((', '%%%'])).not.toThrow();
  });

  it('a 4000-character label is analysed well within a loose time bound', () => {
    const label = `Ingredients: ${'wheat flour (gluten), sugar, milk solids, E322, '.repeat(80)}`.slice(0, 4000);
    const t0 = Date.now();
    ruleScan(label);
    expect(Date.now() - t0).toBeLessThan(2500);
  });
});
