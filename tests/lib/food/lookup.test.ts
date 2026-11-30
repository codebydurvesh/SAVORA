import { describe, expect, it } from 'vitest';
import { FOOD_CATALOG, findFood, levenshtein, normalizeName, searchFoods, singularize } from '@/lib/food';

const id = (name: string) => findFood(name)?.id ?? null;

describe('normalizeName / singularize', () => {
  it('singularises food plurals', () => {
    expect(singularize('berries')).toBe('berry');
    expect(singularize('tomatoes')).toBe('tomato');
    expect(singularize('potatoes')).toBe('potato');
    expect(singularize('leaves')).toBe('leaf');
    expect(singularize('olives')).toBe('olive');
    expect(singularize('cloves')).toBe('clove');
    expect(singularize('radishes')).toBe('radish');
    expect(singularize('chilies')).toBe('chili');
    expect(singularize('hummus')).toBe('hummus');
    expect(singularize('asparagus')).toBe('asparagus');
    expect(singularize('molasses')).toBe('molasses');
  });

  it('normalises accents, punctuation, parentheses and case', () => {
    expect(normalizeName('  Crème Fraîche ')).toBe('creme fraiche');
    expect(normalizeName('Lady’s Finger (Bhindi)')).toBe('lady finger');
    expect(normalizeName('All-Purpose FLOUR')).toBe('all purpose flour');
    expect(normalizeName('Salt & Pepper')).toBe('salt and pepper');
    expect(normalizeName('')).toBe('');
  });
});

describe('levenshtein', () => {
  it('computes edit distance with an early exit', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('paneer', 'panner')).toBe(1);
    expect(levenshtein('abc', 'abc')).toBe(0);
    expect(levenshtein('abcdef', 'uvwxyz', 2)).toBe(3); // bounded: max + 1
  });
});

describe('findFood - exact, aliases, plurals', () => {
  it.each([
    ['Paneer', 'paneer'],
    ['paneer cubes', 'paneer'],
    ['Eggs', 'egg'],
    ['Tomatoes', 'tomato'],
    ['Basmati Rice', 'rice'],
    ['chawal', 'rice'],
    ['atta', 'atta'],
    ['Maida', 'maida'],
    ['plain flour', 'maida'],
    ['besan', 'besan'],
    ['dahi', 'yogurt'],
    ['Curd', 'yogurt'],
    ['yoghurt', 'yogurt'],
    ['jeera', 'cumin'],
    ['haldi', 'turmeric'],
    ['ghee', 'ghee'],
    ['cilantro', 'coriander_leaves'],
    ['coriander', 'coriander_leaves'],
    ['dhania', 'coriander_leaves'],
    ['eggplant', 'eggplant'],
    ['aubergine', 'eggplant'],
    ['brinjal', 'eggplant'],
    ['capsicum', 'bell_pepper'],
    ['bell peppers', 'bell_pepper'],
    ['green onions', 'spring_onion'],
    ['scallions', 'spring_onion'],
    ['bhindi', 'okra'],
    ['lady finger', 'okra'],
    ['Cheddar cheese', 'cheese'],
    ['prawns', 'shrimp'],
    ['moong dal', 'moong_dal'],
    ['rajma', 'kidney_beans'],
    ['chole', 'chickpeas'],
    ['kasuri methi', 'kasuri_methi'],
    ['fresh methi', 'fenugreek_leaves'],
    ['sendha namak', 'salt'],
  ])('%s -> %s', (name, expected) => {
    expect(id(name)).toBe(expected);
  });

  it('is case/space insensitive and memoised', () => {
    expect(id('  PANEER  ')).toBe('paneer');
    expect(findFood('paneer')).toBe(findFood('PANEER'));
  });
});

describe('findFood - qualifiers, alternatives, sub-phrases', () => {
  it.each([
    ['Ripe avocado', 'avocado'],
    ['boneless skinless chicken breast', 'chicken_breast'],
    ['fresh coriander leaves', 'coriander_leaves'],
    ['Large shrimp', 'shrimp'],
    ['Mixed mushrooms', 'mushroom'],
    ['Frozen mixed berries', 'mixed_berries'],
    ['finely chopped onion', 'onion'],
    ['red onion', 'onion'],
    ['Pancetta or bacon', 'bacon'],
    ['Chicken or tofu', 'chicken'],
    ['Salt and pepper', 'salt'],
    ['cilantro/coriander', 'coriander_leaves'],
    ['salt, to taste', 'salt'],
    ['tomato wedges', 'tomato'],
    ['olive oil', 'olive_oil'],
    ['extra virgin olive oil', 'olive_oil'],
    ['oil olive', 'olive_oil'], // reordered words
    ['peas and carrots', 'mixed_vegetables'],
    ['Cooked rice', 'rice_cooked'],
  ])('%s -> %s', (name, expected) => {
    expect(id(name)).toBe(expected);
  });

  it('does not let vague head nouns hijack unrelated foods', () => {
    expect(id('almond butter')).toBeNull();
    expect(id('ice cream')).toBeNull();
    expect(id('coconut water')).toBeNull();
    expect(id('cocoa butter')).toBeNull();
    expect(id('peanut butter')).toBe('peanut_butter');
  });
});

describe('findFood - misspellings', () => {
  it.each([
    ['tomatoe', 'tomato'],
    ['brocoli', 'broccoli'],
    ['panner', 'paneer'],
    ['cinamon', 'cinnamon'],
    ['chiken', 'chicken'],
    ['corriander', 'coriander_leaves'],
    ['tumeric', 'turmeric'],
    ['garlik', 'garlic'],
    ['chiken breast', 'chicken_breast'],
    ['mashroom', 'mushroom'],
    ['spinch', 'spinach'],
  ])('%s -> %s', (name, expected) => {
    expect(id(name)).toBe(expected);
  });

  it('does not confuse near-miss words (false positive guard)', () => {
    expect(id('pear')).toBe('pear'); // not pea
    expect(id('peas')).toBe('green_peas');
    expect(id('lime')).toBe('lime'); // not lemon
    expect(id('lemon')).toBe('lemon');
    expect(id('beet')).toBe('beetroot'); // not beef
    expect(id('beef')).toBe('beef');
    expect(id('corn')).toBe('sweet_corn');
    expect(id('cornstarch')).toBe('cornstarch');
  });

  it('returns null for gibberish and for foods that are not in the catalogue', () => {
    for (const bad of ['xqzvb', 'unicorn tears', 'zzzzzz', 'durian', 'tempeh', '12345', '', '   ']) {
      expect(findFood(bad), bad).toBeNull();
    }
    expect(findFood(undefined as unknown as string)).toBeNull();
    expect(findFood(null as unknown as string)).toBeNull();
    expect(findFood('x'.repeat(500))).toBeNull();
  });
});

describe('findFood - every catalogue name and alias resolves to its own item', () => {
  it('round-trips ids, names and aliases', () => {
    const wrong: string[] = [];
    for (const item of FOOD_CATALOG) {
      for (const label of [item.name, ...item.aliases]) {
        const got = findFood(label);
        if (got?.id !== item.id) wrong.push(`"${label}" -> ${got?.id ?? 'null'} (expected ${item.id})`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('searchFoods', () => {
  it('ranks exact and prefix matches first', () => {
    expect(searchFoods('paneer')[0].id).toBe('paneer');
    expect(searchFoods('pan').map((f) => f.id)).toContain('paneer');
    expect(searchFoods('chick').map((f) => f.id)).toEqual(expect.arrayContaining(['chickpeas', 'chicken']));
  });

  it('finds by alias and tolerates a typo', () => {
    expect(searchFoods('jeera')[0].id).toBe('cumin');
    expect(searchFoods('brocoli').map((f) => f.id)).toContain('broccoli');
  });

  it('respects the limit and handles empty input', () => {
    expect(searchFoods('a', 3).length).toBeLessThanOrEqual(3);
    expect(searchFoods('')).toEqual([]);
    expect(searchFoods('   ')).toEqual([]);
    expect(searchFoods('onion', 0)).toEqual([]);
  });

  it('returns unique items', () => {
    const r = searchFoods('oil', 20).map((f) => f.id);
    expect(new Set(r).size).toBe(r.length);
    expect(r).toContain('olive_oil');
  });
});
