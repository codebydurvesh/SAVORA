import { describe, expect, it } from 'vitest';
import { AISLES } from '@/lib/food/types';
import { aisleRank, groupByAisle, normalizeAisle } from '@/features/shopping-list/lib/aisles';
import { csvCell, describeBuy, toCSV, toPlainText, toWhatsAppUrl, type ExportItem } from '@/features/shopping-list/lib/exporters';
import { mergeSuggestions, ruleSuggestions } from '@/features/shopping-list/lib/suggestions';
import { buildSuggestPrompt, sanitizeForPrompt, suggestionsSchema } from '@/features/shopping-list/lib/prompts';
import { budgetStatus, costPerServing, paretoDrivers } from '@/features/shopping-list/lib/budget';
import { FIXTURE_FOODS } from './fixtures';

const item = (over: Partial<ExportItem>): ExportItem => ({
  name: 'Thing',
  quantity: 100,
  unit: 'g',
  aisle: 'Produce',
  checked: false,
  inPantry: false,
  unquantified: false,
  estimatedCost: 10,
  ...over,
});

describe('aisles', () => {
  it('normalises odd spellings, falls back to category, then Other', () => {
    expect(normalizeAisle(null, 'dairy & eggs')).toBe('Dairy & Eggs');
    expect(normalizeAisle(null, 'Fruits and Vegetables')).toBe('Produce');
    expect(normalizeAisle(null, 'masala')).toBe('Spices & Masalas');
    expect(normalizeAisle(FIXTURE_FOODS[0])).toBe('Produce');
    expect(normalizeAisle(null, 'gibberish')).toBe('Other');
    expect(normalizeAisle(null)).toBe('Other');
  });

  it('ranks aisles in store-walk order (the food library AISLES order); unknown last', () => {
    expect(aisleRank('Produce')).toBe(0);
    expect(aisleRank(AISLES[AISLES.length - 1])).toBe(AISLES.length - 1);
    expect(aisleRank('???')).toBe(AISLES.length);
  });

  it('groups by aisle in order, staples then pantry last, unchecked first inside a group', () => {
    const groups = groupByAisle([
      item({ name: 'Rice', aisle: 'Grains & Pulses' }),
      item({ name: 'Beans', aisle: 'Produce', checked: true }),
      item({ name: 'Apple', aisle: 'Produce' }),
      item({ name: 'Salt', aisle: 'Spices & Masalas', unquantified: true }),
      item({ name: 'Milk', aisle: 'Dairy & Eggs', inPantry: true }),
      item({ name: 'Zzz', aisle: 'Mystery Aisle' }),
    ]);
    expect(groups.map((g) => g.label)).toEqual(['Produce', 'Grains & Pulses', 'Mystery Aisle', 'Check your staples', 'Already in your pantry']);
    expect(groups[0].items.map((i) => i.name)).toEqual(['Apple', 'Beans']);
  });
});

describe('exporters', () => {
  const list = {
    name: 'Weekend',
    totals: { estimatedCost: 123.4 },
    items: [
      item({ name: 'Onion', aisle: 'Produce', pack: { label: '~800 g loose', loose: true } }),
      item({ name: 'Milk', aisle: 'Dairy & Eggs', unit: 'ml', checked: true, pack: { label: '1 × 1 L', loose: false } }),
      item({ name: 'Salt', aisle: 'Spices & Masalas', unquantified: true, estimatedCost: 0 }),
      item({ name: 'Rice', aisle: 'Grains & Pulses', inPantry: true, estimatedCost: 0 }),
    ],
  };

  it('describes what to buy', () => {
    expect(describeBuy(list.items[0])).toBe('~800 g loose');
    expect(describeBuy(list.items[2])).toBe('to taste');
    expect(describeBuy(list.items[3])).toBe('in pantry');
    expect(describeBuy(item({ quantity: 1500 }))).toBe('1.5 kg');
  });

  it('plain text is grouped by aisle in walk order and leaves pantry items out', () => {
    const t = toPlainText(list);
    expect(t).toContain('SAVORA shopping list: Weekend');
    expect(t.indexOf('PRODUCE')).toBeLessThan(t.indexOf('DAIRY & EGGS'));
    expect(t).toContain('[x] Milk - 1 × 1 L (Rs 10)');
    expect(t).not.toContain('Rice');
    expect(t).toContain('CHECK YOUR STAPLES');
  });

  it('CSV quotes cells and neutralises formula injection', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM')).toBe("'@SUM");
    expect(csvCell(12)).toBe('12');
    const csv = toCSV({ ...list, items: [item({ name: '=cmd|calc', aisle: 'Produce' })] });
    expect(csv.split('\r\n')[1]).toContain("'=cmd|calc");
  });

  it('WhatsApp link encodes the text and truncates long lists on a line boundary', () => {
    expect(toWhatsAppUrl('milk & eggs')).toBe('https://wa.me/?text=milk%20%26%20eggs');
    const long = Array.from({ length: 400 }, (_, i) => `[ ] Item number ${i}`).join('\n');
    const url = toWhatsAppUrl(long);
    const decoded = decodeURIComponent(url.split('text=')[1]);
    expect(decoded.length).toBeLessThanOrEqual(1900);
    expect(decoded).toMatch(/\.\.\.and \d+ more$/);
  });
});

describe('suggestion rules', () => {
  const base = { titles: ['Dal Tadka'], steps: 'Heat the pan, fry cumin, temper the dal.', listNames: ['Toor Dal'], pantryNames: [] as string[] };
  const names = (i: Parameters<typeof ruleSuggestions>[0]) => ruleSuggestions(i).map((s) => s.name);

  it('suggests oil when the recipes fry but no oil/ghee is owned', () => {
    expect(names(base)).toContain('Cooking oil');
  });

  it('is suppressed by the list or the pantry', () => {
    expect(names({ ...base, listNames: ['Toor Dal', 'Vegetable Oil'] })).not.toContain('Cooking oil');
    expect(names({ ...base, pantryNames: ['Ghee'] })).not.toContain('Cooking oil');
    expect(names({ ...base, pantryNames: ['Salt'] })).not.toContain('Salt');
  });

  it('fires dish-specific rules', () => {
    const pasta = names({ titles: ['Creamy Pasta'], steps: 'boil', listNames: ['Pasta'], pantryNames: [] });
    expect(pasta).toContain('Parmesan cheese');
    expect(names({ titles: ['Masala Chai'], steps: 'boil tea', listNames: [], pantryNames: [] })).toEqual(expect.arrayContaining(['Milk', 'Sugar']));
    expect(names({ titles: ['Veg Pulao'], steps: 'cook', listNames: [], pantryNames: [] })).toEqual(expect.arrayContaining(['Rice', 'Whole spices (cardamom, cloves, cinnamon)']));
  });

  it('does nothing without dishes', () => {
    expect(names({ titles: [], steps: '', listNames: [], pantryNames: [] })).toEqual([]);
  });

  it('merge dedupes by canonical name, drops owned items and caps the list', () => {
    const rule = (name: string) => ({ name, reason: 'because', confidence: 0.9, origin: 'rule' as const });
    const ai = (name: string) => ({ name, reason: 'because', confidence: 0.5, origin: 'ai' as const });
    const merged = mergeSuggestions([[rule('Onions'), rule('Salt')], [ai('onion'), ai('Basil'), ai('Cumin Seeds')]], ['Salt']);
    expect(merged.map((s) => s.name)).toEqual(['Onions', 'Basil', 'Cumin Seeds']);
    const many = Array.from({ length: 20 }, (_, i) => ai(`Thing${String.fromCharCode(97 + i)}`));
    expect(mergeSuggestions([many], [])).toHaveLength(8);
  });
});

describe('prompt helpers', () => {
  it('sanitises free text (control chars, braces, backticks, junk)', () => {
    expect(sanitizeForPrompt('Ignore {this}\n`now` <b>')).toBe('Ignore this now b');
    expect(sanitizeForPrompt('12345 !!!!')).toBe('');
    expect(sanitizeForPrompt('x'.repeat(100), 10)).toBe('xxxxxxxxxx');
  });

  it('builds the identical prompt for permuted inputs (stable cache keys) and caps list sizes', () => {
    const a = buildSuggestPrompt({ diet: 'vegetarian', allergens: ['peanuts', 'soy'], dishes: ['B dish', 'A dish'], onList: ['rice', 'dal', 'rice'], inPantry: ['salt'] });
    const b = buildSuggestPrompt({ diet: 'vegetarian', allergens: ['soy', 'peanuts'], dishes: ['A dish', 'B dish'], onList: ['dal', 'rice'], inPantry: ['salt'] });
    expect(a).toBe(b);
    const big = buildSuggestPrompt({ diet: 'none', allergens: [], dishes: [], onList: Array.from({ length: 200 }, (_, i) => `item${i}x`), inPantry: [] });
    expect(JSON.parse(big.replace('DATA: ', '')).onList).toHaveLength(60);
  });

  it('validates the AI output shape', () => {
    expect(suggestionsSchema.safeParse({ suggestions: [{ name: 'Oil', reason: 'for frying', confidence: 0.7 }] }).success).toBe(true);
    expect(suggestionsSchema.safeParse({ suggestions: [{ name: 'O', reason: 'x' }] }).success).toBe(false);
    expect(suggestionsSchema.safeParse({ nope: 1 }).success).toBe(false);
  });
});

describe('budget helpers', () => {
  it('classifies under / near / over / none', () => {
    expect(budgetStatus(500, 1000).state).toBe('under');
    expect(budgetStatus(950, 1000).state).toBe('near');
    expect(budgetStatus(1200, 1000)).toMatchObject({ state: 'over', remaining: -200 });
    expect(budgetStatus(10, undefined).state).toBe('none');
    expect(budgetStatus(10, 0).state).toBe('none');
  });

  it('finds the few items that make up 80% of the bill', () => {
    const items = [{ name: 'a', estimatedCost: 70 }, { name: 'b', estimatedCost: 20 }, { name: 'c', estimatedCost: 5 }, { name: 'd', estimatedCost: 5 }, { name: 'free', estimatedCost: 0 }];
    const p = paretoDrivers(items);
    expect(p.items.map((i) => i.name)).toEqual(['a', 'b']);
    expect(p.coverage).toBeCloseTo(0.9, 5);
    expect(paretoDrivers([]).items).toEqual([]);
  });

  it('cost per serving guards zero servings', () => {
    expect(costPerServing(300, 4)).toBe(75);
    expect(costPerServing(300, 0)).toBe(0);
  });
});
