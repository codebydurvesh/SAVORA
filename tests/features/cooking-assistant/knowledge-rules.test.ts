import { describe, expect, it } from 'vitest';
import { getBaseIndex, MIN_ANSWER_SCORE, search, stem, tokenize } from '@/features/cooking-assistant/lib/knowledge';
import { buildQuickPrompts } from '@/features/cooking-assistant/lib/quickPrompts';
import { answerWithRules, classify, isLocalFastPath } from '@/features/cooking-assistant/lib/rulesEngine';
import { findIngredientIndex, linkIngredients } from '@/features/cooking-assistant/lib/stepIngredients';
import { PANCAKES, RISOTTO } from './fixtures';

describe('BM25 knowledge index', () => {
  const top = (q: string) => search(getBaseIndex(), q, 1)[0];
  it('tokenises, removes stop words and stems', () => {
    expect(tokenize('How do I know when the chickens are cooking?')).toEqual(['chicken', 'cook']);
    expect(stem('simmering')).toBe('simmer');
    expect(stem('onions')).toBe('onion');
  });
  it('finds the chicken doneness fact', () => {
    const hit = top('how do I know when chicken is cooked');
    expect(hit.doc.id).toBe('doneness:chicken');
    expect(hit.score).toBeGreaterThan(MIN_ANSWER_SCORE);
  });
  it('finds the buttermilk substitution and the tadka glossary entry', () => {
    expect(top('no buttermilk what can I swap').doc.id).toBe('substitution:buttermilk');
    expect(top('what is tempering').doc.id).toBe('glossary:tadka');
  });
  it('expands synonyms (done ~ ready, swap ~ substitute)', () => {
    expect(search(getBaseIndex(), 'is my risotto ready', 1)[0].doc.id).toBe('doneness:risotto');
    expect(search(getBaseIndex(), 'swap for eggs', 1)[0].doc.id).toBe('substitution:egg');
  });
  it('limits to kinds and handles empty queries', () => {
    expect(search(getBaseIndex(), 'chicken', 3, ['glossary']).every((h) => h.doc.kind === 'glossary')).toBe(true);
    expect(search(getBaseIndex(), '', 3)).toEqual([]);
    expect(search(getBaseIndex(), 'the a of', 3)).toEqual([]);
  });
});

describe('step <-> ingredient linking', () => {
  it('links pancake ingredients to the steps that use them', () => {
    const { byStep, firstUse } = linkIngredients(PANCAKES.ingredients, PANCAKES.steps);
    const names = (si: number) => byStep[si].map((i) => PANCAKES.ingredients[i].name);
    expect(names(0)).toEqual(expect.arrayContaining(['All-purpose flour', 'Sugar', 'Baking powder']));
    expect(names(1)).toEqual(expect.arrayContaining(['Milk', 'Eggs', 'Butter']));
    expect(names(3)).toEqual([]); // "batter" is not an ingredient
    expect(firstUse[PANCAKES.ingredients.findIndex((i) => i.name === 'Milk')]).toBe(1);
  });
  it('links risotto singular/plural and multi-word names', () => {
    const { byStep } = linkIngredients(RISOTTO.ingredients, RISOTTO.steps);
    const names = (si: number) => byStep[si].map((i) => RISOTTO.ingredients[i].name);
    expect(names(0)).toEqual(expect.arrayContaining(['Mushrooms', 'Butter']));
    expect(names(1)).toEqual(expect.arrayContaining(['Shallots', 'Arborio rice'].slice(0, 1)));
    expect(names(2)).toContain('White wine');
    expect(names(3)).toContain('Vegetable broth');
    expect(names(4)).toEqual(expect.arrayContaining(['Parmesan cheese', 'Mushrooms']));
  });
  it('finds an ingredient from a spoken query', () => {
    expect(PANCAKES.ingredients[findIngredientIndex('the flour', PANCAKES.ingredients)!].name).toBe('All-purpose flour');
    expect(PANCAKES.ingredients[findIngredientIndex('eggs', PANCAKES.ingredients)!].name).toBe('Eggs');
    expect(findIngredientIndex('unicorn tears', PANCAKES.ingredients)).toBeNull();
  });
});

describe('rules engine', () => {
  it('classifies questions', () => {
    expect(classify('how much salt do I need')).toBe('amount');
    expect(classify('what can I use instead of buttermilk')).toBe('substitution');
    expect(classify('how do I know when it is done')).toBe('doneness');
    expect(classify('what does deglaze mean')).toBe('technique');
    expect(classify('how long do leftovers last in the fridge')).toBe('storage');
    expect(classify("what's next")).toBe('step');
    expect(classify('how long should I simmer')).toBe('time');
    expect(classify('is this safe for me')).toBe('allergen');
    expect(classify('banana')).toBe('general');
  });
  it('answers amounts scaled by servings', () => {
    const a = answerWithRules('how much milk do I need', { recipe: PANCAKES, factor: 2 });
    expect(a.intent).toBe('amount');
    expect(a.text).toContain('3 cups');
    expect(a.text).toContain('8 servings');
    expect(a.text).toContain('step 2');
  });
  it('answers current and next step, and time', () => {
    expect(answerWithRules("what's the next step", { recipe: RISOTTO, stepIndex: 0 }).text).toContain('Cook shallots');
    expect(answerWithRules("what's next", { recipe: RISOTTO, stepIndex: 4 }).text).toContain('last step');
    expect(answerWithRules('how long', { recipe: RISOTTO, stepIndex: 1 }).text).toContain('2 min');
    expect(answerWithRules('how long', { recipe: RISOTTO, stepIndex: 3 }).text).toContain('45 minutes');
  });
  it('suggests substitutions and filters by allergens and diet', () => {
    const plain = answerWithRules('what can I use instead of milk');
    expect(plain.text).toContain('oat milk');
    expect(plain.links?.[0].href).toBe('/substitutions?ingredient=milk');
    const nutAllergy = answerWithRules('what can I use instead of milk', { profile: { allergens: ['tree_nuts', 'soy'] } });
    expect(nutAllergy.text).not.toContain('almond');
    expect(nutAllergy.text).not.toContain('soy milk');
    expect(nutAllergy.text).toContain('skipped');
    const vegan = answerWithRules('substitute for butter', { profile: { dietType: 'vegan' } });
    expect(vegan.text).not.toContain('ghee');
    expect(vegan.text).toContain('coconut oil');
    const lactose = answerWithRules('what can I use instead of buttermilk', { profile: { intolerances: ['lactose'] } });
    expect(lactose.text).toContain('soy milk');
    expect(lactose.text).not.toContain('plain yoghurt');
  });
  it('unknown substitutions point at the full guide', () => {
    const a = answerWithRules('what can I use instead of dragonfruit');
    expect(a.links?.[0].href).toContain('dragonfruit');
  });
  it('answers doneness, technique and storage', () => {
    expect(answerWithRules('how do I know when chicken is cooked').text).toContain('74 C');
    expect(answerWithRules('what does deglaze mean').text).toMatch(/Deglaze/);
    expect(answerWithRules('explain tempering').text).toMatch(/Tadka/);
    const storage = answerWithRules('how long does cooked rice last in the fridge');
    expect(storage.intent).toBe('storage');
    expect(storage.text.length).toBeGreaterThan(20);
  });
  it('checks recipe allergens against the profile', () => {
    const a = answerWithRules('is this safe for me', { recipe: PANCAKES, profile: { allergens: ['eggs'], dietType: 'vegan' } });
    expect(a.text).toContain('Warning');
    expect(a.text).toContain('not tagged vegan');
    const ok = answerWithRules('is this safe for me', { recipe: PANCAKES, profile: { allergens: ['peanuts'] } });
    expect(ok.text).not.toContain('Warning');
  });
  it('falls back to help for nonsense and never throws', () => {
    expect(answerWithRules('zzzz qqqq').intent).toBe('help');
    expect(answerWithRules('').intent).toBe('help');
    expect(() => answerWithRules('how much', {})).not.toThrow();
  });
  it('knows which questions are exact local answers', () => {
    expect(isLocalFastPath('how much salt')).toBe(true);
    expect(isLocalFastPath('what does deglaze mean')).toBe(false);
  });
});

describe('quick prompts', () => {
  it('builds step-aware chips', () => {
    const chips = buildQuickPrompts(RISOTTO, 2);
    expect(chips.length).toBe(4);
    expect(chips.some((c) => /substitute for white wine/i.test(c))).toBe(true);
  });
  it('uses general chips without a recipe', () => {
    expect(buildQuickPrompts(null).length).toBe(4);
  });
});
