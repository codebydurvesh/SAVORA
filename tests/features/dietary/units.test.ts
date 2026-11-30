import { describe, expect, it } from 'vitest';
import { SAMPLE_LABELS } from '@/features/dietary/data/sample-labels';
import { mergeAiFindings } from '@/features/dietary/lib/ai-merge';
import { highlightSegments, parseLabel, sanitizeLabel } from '@/features/dietary/lib/label-parser';
import { applyPatch, DEFAULT_PROFILE, diffProfile, hasConstraints, isPristine, ProfilePatchSchema, toMongoUpdate, withProfileDefaults } from '@/features/dietary/lib/profile';
import { quickBadge } from '@/features/dietary/lib/quick-badge';
import { buildSafeRecipeFilter } from '@/features/dietary/lib/recipe-filter';
import { analyzeRecipe, evaluateRecipe } from '@/features/dietary/lib/safety-score';
import { assembleResult, ruleScan, shouldUseAi } from '@/features/dietary/server/scan';
import type { ProfileDTO, ScanFinding } from '@/features/dietary/types';

const profile = (p: Partial<ProfileDTO>): ProfileDTO => withProfileDefaults(p);

describe('label parser', () => {
  it('flattens nested parentheses and keeps parents', () => {
    const { items, statements } = parseLabel('Ingredients: Chocolate (sugar, cocoa mass, emulsifier (soy lecithin E322)), milk powder (12%). Contains: milk. May contain nuts.');
    expect(items.map((i) => i.text)).toEqual(['Chocolate', 'sugar', 'cocoa mass', 'emulsifier', 'soy lecithin E322', 'milk powder']);
    expect(items.find((i) => i.text === 'soy lecithin E322')?.parent).toBe('emulsifier');
    expect(items.find((i) => i.text === 'sugar')?.parent).toBe('Chocolate');
    expect(statements).toEqual(['Contains: milk.', 'May contain nuts.']);
  });

  it('strips percentages and section prefixes, handles unicode', () => {
    const { items } = parseLabel('Ingredients: Wheat flour (58%), crème fraîche 3%, Masala sachet: spices (turmeric, chilli)');
    expect(items.map((i) => i.text)).toEqual(['Wheat flour', 'crème fraîche', 'spices', 'turmeric', 'chilli']);
  });

  it('works without an "Ingredients:" prefix and with an allergy-advice tail only', () => {
    expect(parseLabel('sugar, palm oil, salt').items).toHaveLength(3);
    expect(parseLabel('Allergy advice: Contains wheat and milk.').statements).toHaveLength(1);
  });

  it('bounds runaway input (unbalanced brackets, huge lists) and strips control characters', () => {
    const evil = `Ingredients: ${'('.repeat(500)}milk${')'.repeat(3)}`;
    expect(() => parseLabel(evil)).not.toThrow();
    expect(parseLabel(`x, `.repeat(1000)).items.length).toBeLessThanOrEqual(150);
    expect(sanitizeLabel('a\u0000b\u0007c')).toBe('a b c');
    expect(sanitizeLabel('x'.repeat(9000))).toHaveLength(4000);
  });

  it('highlights needles without producing HTML', () => {
    const segs = highlightSegments('Wheat flour, PEANUT butter', ['peanut', 'wheat']);
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['Wheat', 'PEANUT']);
    expect(segs.map((s) => s.text).join('')).toBe('Wheat flour, PEANUT butter');
    expect(highlightSegments('a(b', ['(b)x', '.*'])).toEqual([{ text: 'a(b', hit: false }]);
  });
});

describe('label scanner (rules)', () => {
  it('biscuit sample: gluten, milk, soy certain-ish, peanuts and tree nuts only as trace', () => {
    const rs = ruleScan(SAMPLE_LABELS[0].text);
    const by = (id: string) => rs.findings.find((f) => f.allergen === id);
    expect(['certain', 'likely']).toContain(by('gluten')?.level);
    expect(['certain', 'likely']).toContain(by('milk')?.level);
    expect(by('soy')).toBeDefined();
    expect(by('peanuts')?.level).toBe('trace');
    expect(by('tree_nuts')?.level).toBe('trace');
    expect(rs.analysis.additives.map((a) => a.code)).toEqual(expect.arrayContaining(['E322']));
  });

  it('noodle sample finds hidden gluten, MSG additives and mustard / celery', () => {
    const rs = ruleScan(SAMPLE_LABELS[1].text);
    expect(rs.findings.map((f) => f.allergen)).toEqual(expect.arrayContaining(['gluten', 'soy', 'mustard', 'celery', 'sesame', 'eggs']));
    expect(rs.analysis.additives.some((a) => a.intolerances?.includes('msg'))).toBe(true);
  });

  it('personal verdict: peanut-allergic user gets caution for a trace warning, unsafe for a real ingredient', () => {
    const p = profile({ allergens: ['peanuts'] });
    const trace = ruleScan(SAMPLE_LABELS[0].text);
    expect(assembleResult(trace, trace.findings, p, { engine: 'rules' }).personal?.verdict).toBe('caution');
    const real = ruleScan('Ingredients: roasted peanuts, salt, groundnut oil');
    const res = assembleResult(real, real.findings, p, { engine: 'rules' });
    expect(res.personal?.verdict).toBe('unsafe');
    expect(res.risk).toBe('high');
  });

  it('a vegan user is told when a label is not vegan, with diet reasons for the matrix', () => {
    const rs = ruleScan(SAMPLE_LABELS[2].text);
    const res = assembleResult(rs, rs.findings, profile({ dietType: 'vegan' }), { engine: 'rules' });
    expect(res.personal?.verdict).toBe('unsafe');
    expect(res.diets.vegan?.compliant).toBe(false);
    expect(res.diets.vegetarian?.compliant).toBe(false); // shellac
    expect(res.diets.keto).toBeUndefined();
  });

  it('only asks for AI when asked or when the rules do not understand the label', () => {
    expect(shouldUseAi(ruleScan(SAMPLE_LABELS[0].text), false)).toBe(false);
    expect(shouldUseAi(ruleScan(SAMPLE_LABELS[0].text), true)).toBe(true);
    expect(shouldUseAi(ruleScan('Ingredients: zorblax extract, quindle gum, vexel paste, snarf'), false)).toBe(true);
  });
});

describe('safety score', () => {
  const stirFry = {
    title: 'Vegetable Stir Fry',
    servings: 4,
    ingredients: [
      { name: 'Broccoli florets', quantity: '2 cups' },
      { name: 'Soy sauce', quantity: '3 tbsp' },
      { name: 'Garlic', quantity: '4 cloves minced' },
      { name: 'Sesame oil', quantity: '2 tbsp' },
    ],
  };

  it('a certain profile allergen caps the score at 10, is unsafe and names the ingredient', () => {
    const r = analyzeRecipe(stirFry, profile({ allergens: ['sesame'] }));
    expect(r.score).toBeLessThanOrEqual(10);
    expect(r.verdict).toBe('unsafe');
    expect(r.warnings[0]).toMatchObject({ severity: 'danger', kind: 'allergen', allergen: 'sesame' });
    expect(r.warnings[0].message).toContain('Sesame oil');
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.breakdown[0].delta).toBeLessThan(0);
  });

  it('no profile -> neutral report, but allergens and satisfied diets are still listed', () => {
    const r = analyzeRecipe(stirFry, null);
    expect(r.personal).toBe(false);
    expect(r.score).toBe(100);
    expect(r.allergens.map((f) => f.allergen)).toEqual(expect.arrayContaining(['soy', 'gluten', 'sesame']));
    expect(r.satisfiesDiets).toContain('vegan');
  });

  it('diet violations are named and penalised; adding any violation never raises the score', () => {
    const base = profile({ dietType: 'vegetarian' });
    const veg = analyzeRecipe({ servings: 2, ingredients: [{ name: 'Paneer', quantity: '200 g' }, { name: 'Spinach', quantity: '2 cups' }] }, base);
    const withMeat = analyzeRecipe({ servings: 2, ingredients: [{ name: 'Paneer', quantity: '200 g' }, { name: 'Chicken breast', quantity: '200 g' }] }, base);
    const withMore = analyzeRecipe({ servings: 2, ingredients: [{ name: 'Chicken breast', quantity: '200 g' }, { name: 'Fish sauce', quantity: '1 tbsp' }] }, base);
    expect(veg.verdict).not.toBe('unsafe');
    expect(withMeat.score).toBeLessThan(veg.score);
    expect(withMore.score).toBeLessThanOrEqual(withMeat.score);
    expect(withMeat.diet).toMatchObject({ required: 'vegetarian', compliant: false });
    expect(withMeat.warnings.some((w) => w.kind === 'diet' && w.message.includes('Chicken breast'))).toBe(true);
  });

  it('intolerances are soft by default and hard in strict mode; dislikes are info', () => {
    const p = profile({ intolerances: ['lactose'], dislikedIngredients: ['mushroom'] });
    const recipe = { servings: 2, ingredients: [{ name: 'Heavy cream', quantity: '1 cup' }, { name: 'Mixed mushrooms', quantity: '200 g' }] };
    const soft = analyzeRecipe(recipe, p);
    expect(soft.verdict).not.toBe('unsafe');
    expect(soft.warnings.some((w) => w.kind === 'intolerance')).toBe(true);
    expect(soft.warnings.find((w) => w.kind === 'dislike')?.severity).toBe('info');
    expect(analyzeRecipe(recipe, p, { strictIntolerances: true }).verdict).toBe('unsafe');
  });

  it('score is clamped, breakdown explains it, and reliability downgrades "safe" for unknown ingredients', () => {
    const r = analyzeRecipe({ servings: 1, ingredients: [{ name: 'Zorblax extract', quantity: '1 cup' }, { name: 'Quindle gum', quantity: '2 tbsp' }] }, profile({ dietType: 'vegan' }));
    expect(r.reliability).toBe('low');
    expect(r.verdict).toBe('caution');
    const heavy = analyzeRecipe(stirFry, profile({ allergens: ['sesame', 'soy', 'gluten'], dietType: 'jain', intolerances: ['gluten'], dislikedIngredients: ['broccoli'] }));
    expect(heavy.score).toBeGreaterThanOrEqual(0);
    expect(heavy.score).toBeLessThanOrEqual(10);
  });

  it('what-if diet override and evaluateRecipe brief', () => {
    const r = analyzeRecipe(stirFry, profile({}), { dietOverride: 'gluten_free' });
    expect(r.diet.required).toBe('gluten_free');
    expect(r.diet.compliant).toBe(false);
    const brief = evaluateRecipe(stirFry, profile({ allergens: ['sesame'] }));
    expect(brief).toMatchObject({ verdict: 'unsafe' });
    expect(brief.dangerCount).toBeGreaterThan(0);
  });

  it('accepts free-text ingredient lines', () => {
    const r = analyzeRecipe({ ingredients: ['2 tbsp ghee', '1 cup rice'] }, profile({ allergens: ['milk'] }));
    expect(r.verdict).toBe('unsafe');
  });
});

describe('recipe filter (Mongo pushdown)', () => {
  it('builds $exists + $nin, upward-closed $all and an escaped dislike regex', () => {
    const { filter, pushdown } = buildSafeRecipeFilter(profile({ allergens: ['peanuts', 'sesame'], dietType: 'vegetarian', dislikedIngredients: ['c++', '(x', '$', 'bitter gourd'] }));
    expect(pushdown).toEqual({ allergens: ['peanuts', 'sesame'], dietTags: ['vegetarian'], dislikes: ['c++', '(x', '$', 'bitter gourd'] });
    expect(filter).toEqual({
      $and: [
        { allergens: { $exists: true, $nin: ['peanuts', 'sesame'] } },
        { dietTags: { $all: ['vegetarian'] } },
        { ingredients: { $not: { $elemMatch: { name: { $regex: '\\b(?:c\\+\\+|\\(x|\\$|bitter gourd)', $options: 'i' } } } } },
      ],
    });
    const re = new RegExp(((filter!.$and as { ingredients?: { $not: { $elemMatch: { name: { $regex: string } } } } }[])[2].ingredients as never as { $not: { $elemMatch: { name: { $regex: string } } } }).$not.$elemMatch.name.$regex, 'i');
    expect(re.test('Mixed Bitter gourd')).toBe(true);
    expect(re.test('Chicken')).toBe(false);
  });

  it('intolerances only join the allergen list in strict mode; diet can be overridden; pristine -> null', () => {
    const p = profile({ intolerances: ['lactose', 'caffeine'] });
    expect(buildSafeRecipeFilter(p).filter).toBeNull();
    expect(buildSafeRecipeFilter(p, { strictIntolerances: true }).pushdown.allergens).toEqual(['milk']);
    expect(buildSafeRecipeFilter(profile({ dietType: 'vegan' }), { dietOverride: 'none' }).filter).toBeNull();
    expect(buildSafeRecipeFilter(profile({}), { dietOverride: 'keto' }).pushdown.dietTags).toEqual(['keto']);
    expect(buildSafeRecipeFilter(null).filter).toBeNull();
  });

  it('caps the number of dislikes', () => {
    const many = Array.from({ length: 50 }, (_, i) => `food${i}`);
    expect(buildSafeRecipeFilter(profile({ dislikedIngredients: many })).pushdown.dislikes).toHaveLength(30);
  });
});

describe('quick badge (no food-library import)', () => {
  const recipe = { allergens: ['milk', 'peanuts', 'soy', 'gluten', 'eggs'] as ProfileDTO['allergens'], dietTags: ['vegetarian'] as ProfileDTO['dietType'][] as never };
  it('red when a profile allergen is present, amber when the diet is missed, green otherwise', () => {
    expect(quickBadge(recipe, profile({ allergens: ['peanuts'] })).status).toMatchObject({ kind: 'contains', label: 'Contains peanuts', allergens: ['peanuts'] });
    expect(quickBadge(recipe, profile({ dietType: 'vegan' })).status).toMatchObject({ kind: 'diet', label: 'Not vegan' });
    expect(quickBadge(recipe, profile({ dietType: 'vegetarian', allergens: ['fish'] })).status).toMatchObject({ kind: 'safe', label: 'Safe for you' });
  });

  it('icons only (first 4 + count) for guests, pristine profiles and unanalysed recipes', () => {
    const b = quickBadge(recipe, null);
    expect(b.icons).toHaveLength(4);
    expect(b.more).toBe(1);
    expect(b.status.kind).toBe('none');
    expect(quickBadge(recipe, DEFAULT_PROFILE).status.kind).toBe('none');
    expect(quickBadge({}, profile({ allergens: ['milk'] })).status.kind).toBe('none');
  });
});

describe('AI merge (monotone safety)', () => {
  const label = 'Ingredients: sugar, whey powder, E322, natural flavour. May contain traces of almonds.';
  const rs = ruleScan(label);
  const rule = rs.findings;

  it('drops findings whose evidence is not in the label (hallucination)', () => {
    const m = mergeAiFindings(rule, [{ allergen: 'fish', kind: 'contains', evidence: 'anchovy extract', confidence: 0.9 }], label);
    expect(m.dropped).toBe(1);
    expect(m.findings.some((f) => f.allergen === 'fish')).toBe(false);
  });

  it('adds grounded findings, caps confidence at 0.80 and marks them as AI', () => {
    const m = mergeAiFindings(rule, [{ allergen: 'fish', kind: 'contains', evidence: 'natural flavour', confidence: 0.99 }], label);
    const f = m.findings.find((x) => x.allergen === 'fish')!;
    expect(f).toMatchObject({ source: 'ai', level: 'likely' });
    expect(f.confidence).toBeLessThanOrEqual(0.8);
    expect(m.added).toBe(1);
  });

  it('can only reinforce: a rule finding never disappears or loses confidence', () => {
    const before = rule.find((f) => f.allergen === 'milk')!;
    const m = mergeAiFindings(rule, [{ allergen: 'milk', kind: 'contains', evidence: 'whey powder', confidence: 0.1 }], label);
    const after = m.findings.find((f) => f.allergen === 'milk')!;
    expect(after.confidence).toBeGreaterThanOrEqual(before.confidence);
    expect(after.source).toBe('both');
    expect(m.findings.length).toBeGreaterThanOrEqual(rule.length);
    // an empty / unrelated AI answer changes nothing
    expect(mergeAiFindings(rule, [], label).findings).toEqual(rule);
  });

  it('may_contain becomes a trace finding and never downgrades a real one', () => {
    const m = mergeAiFindings(rule, [{ allergen: 'sesame', kind: 'may_contain', evidence: 'natural flavour', confidence: 0.9 }, { allergen: 'milk', kind: 'may_contain', evidence: 'whey powder', confidence: 0.9 }, { allergen: 'soy', kind: 'may_contain', evidence: 'E322', confidence: 0.9 }], label);
    expect(m.findings.find((f) => f.allergen === 'sesame')).toMatchObject({ level: 'trace', source: 'ai' });
    expect(m.findings.find((f) => f.allergen === 'milk')?.level).not.toBe('trace');
    expect(m.findings.find((f) => f.allergen === 'soy')?.level).not.toBe('trace'); // E322 is a real (rule) finding
  });

  it('original findings are not mutated', () => {
    const snapshot = JSON.stringify(rule);
    mergeAiFindings(rule, [{ allergen: 'milk', kind: 'contains', evidence: 'whey powder', confidence: 0.7 }], label);
    expect(JSON.stringify(rule)).toBe(snapshot);
    const f: ScanFinding | undefined = rule[0];
    expect(f).toBeDefined();
  });
});

describe('profile schema and helpers', () => {
  it('accepts any section-5 field, trims, dedupes case-insensitively and strips control characters', () => {
    const r = ProfilePatchSchema.parse({
      dietType: 'jain',
      allergens: ['milk', 'milk', 'sesame'],
      dislikedIngredients: ['  Mushroom ', 'mushroom', 'bitter\u0000 gourd'],
      dailyCalorieTarget: 2100,
      macroTargets: { proteinG: 100, carbsG: 250, fatG: 60 },
      householdSize: 3,
      age: 30,
    });
    expect(r.allergens).toEqual(['milk', 'sesame']);
    expect(r.dislikedIngredients).toEqual(['Mushroom', 'bitter gourd']);
  });

  it('rejects unknown keys (mass assignment), bad enums and out-of-range numbers', () => {
    for (const bad of [{ role: 'admin' }, { $set: { role: 'admin' } }, { dietType: 'carnivore' }, { allergens: ['gold'] }, { householdSize: 0 }, { age: 200 }, { dailyCalorieTarget: 50 }, { intolerances: new Array(31).fill('x') }, { dislikedIngredients: ['x'.repeat(41)] }, { macroTargets: { proteinG: 1, carbsG: 1, fatG: 1, extra: 2 } }]) {
      expect(ProfilePatchSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('builds dotted $set / $unset from parsed keys only; null unsets', () => {
    const patch = ProfilePatchSchema.parse({ dietType: 'vegan', age: null, macroTargets: { proteinG: 1, carbsG: 2, fatG: 3 } });
    expect(toMongoUpdate(patch)).toEqual({ $set: { 'profile.dietType': 'vegan', 'profile.macroTargets': { proteinG: 1, carbsG: 2, fatG: 3 } }, $unset: { 'profile.age': '' } });
    expect(toMongoUpdate({})).toEqual({});
  });

  it('defaults, pristine detection, constraints, diff and in-memory patch', () => {
    expect(withProfileDefaults(null)).toEqual(DEFAULT_PROFILE);
    expect(withProfileDefaults({ allergens: undefined, householdSize: 4 } as never).allergens).toEqual([]);
    expect(isPristine(DEFAULT_PROFILE)).toBe(true);
    expect(isPristine(profile({ cuisinePreferences: ['Thai'] }))).toBe(false);
    expect(hasConstraints(profile({ cuisinePreferences: ['Thai'], weeklyBudget: 100 }))).toBe(false);
    expect(hasConstraints(profile({ intolerances: ['lactose'] }))).toBe(true);
    const draft = { ...DEFAULT_PROFILE, dietType: 'vegan' as const, weeklyBudget: 900 };
    expect(diffProfile(DEFAULT_PROFILE, draft)).toEqual({ dietType: 'vegan', weeklyBudget: 900 });
    expect(diffProfile(draft, { ...draft, weeklyBudget: undefined })).toEqual({ weeklyBudget: null });
    expect(applyPatch(draft, { weeklyBudget: null, allergens: ['soy'] })).toEqual({ ...DEFAULT_PROFILE, dietType: 'vegan', allergens: ['soy'] });
  });
});
