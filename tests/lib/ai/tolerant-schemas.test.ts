/**
 * The AI-output schemas of every feature must tolerate the messiness of REAL model output (quoted numbers, synonyms,
 * wordy sentences, one bad item among good ones) without ever weakening safety: unusable items are dropped, an
 * all-unusable reply still fails (so the repair step / rules fallback runs). Pure tests - no network, no database.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeSchema, keepValid } from '@/lib/ai/json';
import { allergenIdFromWord } from '@/lib/food';
import { explainAiSchema } from '@/features/recommendations/schemas';
import { aiParseSchema } from '@/features/pantry/schemas';
import { estimateOutput } from '@/features/nutrition/lib/schemas';
import { AiLabelSchema } from '@/features/dietary/lib/prompts';
import { mergeAiFindings } from '@/features/dietary/lib/ai-merge';
import { suggestionsSchema } from '@/features/shopping-list/lib/prompts';
import { SuggestSchema } from '@/features/substitutions/lib/aiSuggest';
import { ExplainSchema } from '@/features/substitutions/lib/explain';
import { aiPlanSchema } from '@/features/meal-planner/lib/prompts';

describe('keepValid', () => {
  const item = z.object({ n: z.number() });
  it('drops bad items when something usable remains and trims extras', () => {
    expect(keepValid([{ n: 1 }, { n: 'x' }, { n: 2 }, { n: 3 }], item, 2)).toEqual([{ n: 1 }, { n: 2 }]);
  });
  it('returns an all-bad array untouched (so validation fails and the repair step runs)', () => {
    const bad = [{ n: 'a' }, { n: 'b' }];
    expect(keepValid(bad, item, 5)).toBe(bad);
  });
  it('keeps an empty array empty and passes non-arrays through', () => {
    expect(keepValid([], item, 5)).toEqual([]);
    expect(keepValid('nope', item, 5)).toBe('nope');
  });
});

describe('recommendations explainAiSchema', () => {
  it('truncates an over-long sentence at a word boundary instead of rejecting the reply', () => {
    const long = 'A warm, comforting bowl of lentils and rice that echoes the dishes you love and fits your pantry staples perfectly '.repeat(3);
    const r = explainAiSchema.parse({ items: [{ id: 'a', text: long }] });
    expect(r.items[0].text.length).toBeLessThanOrEqual(160);
    expect(r.items[0].text.endsWith('…')).toBe(true);
    expect(r.items[0].text).not.toMatch(/\s…$/);
  });
  it('accepts numeric ids, drops one malformed item, trims to 6, and still fails when nothing is usable', () => {
    const ok = explainAiSchema.parse({
      items: [{ id: 5, text: 'Lovely dish' }, { id: 'x' }, ...Array.from({ length: 8 }, (_, i) => ({ id: `i${i}`, text: 'Tasty pick' }))],
    });
    expect(ok.items[0].id).toBe('5');
    expect(ok.items).toHaveLength(6);
    expect(explainAiSchema.safeParse({ items: [{ id: 'x' }] }).success).toBe(false);
    expect(explainAiSchema.safeParse({ items: [] }).success).toBe(false);
  });
  it('still describes the item shape for the model contract', () => {
    expect(describeSchema(explainAiSchema)).toMatch(/items: \[\{ id: string(\(max \d+\))?, text: string \}\]/);
  });
});

describe('nutrition estimateOutput', () => {
  const per = { calories: '120', protein: 3, carbs: 20, fat: 2, fiber: 1, sugar: 1, sodium: 5, saturatedFat: 0.5, cholesterol: 0 };
  it('accepts numbers quoted as strings', () => {
    const r = estimateOutput.parse({ items: [{ i: 0, name: 'x', grams: '30', per100g: per, confidence: 'low' }] });
    expect(r.items[0].grams).toBe(30);
    expect(r.items[0].per100g.calories).toBe(120);
  });
  it('still rejects null / non-numeric values', () => {
    expect(estimateOutput.safeParse({ items: [{ i: 0, name: 'x', grams: null, per100g: per, confidence: 'low' }] }).success).toBe(false);
    expect(estimateOutput.safeParse({ items: [{ i: 0, name: 'x', grams: 'lots', per100g: per, confidence: 'low' }] }).success).toBe(false);
  });
});

describe('pantry aiParseSchema', () => {
  it('normalises units, defaults a missing quantity, ignores junk locations and drops rows without a name', () => {
    const r = aiParseSchema.parse({
      items: [
        { name: 'Milk', quantity: '500', unit: 'ML', location: 'fridge', opened: 'true' },
        { name: 'Eggs', quantity: 2, unit: 'pcs', location: 'garage', daysUntilExpiry: 12.6 },
        { name: 'Rajma', quantity: null, unit: null, location: null },
        { name: 'Hing', quantity: 3, unit: 'sachets' },
        { quantity: 1, unit: 'g' },
      ],
    });
    expect(r.items).toHaveLength(4);
    expect(r.items[0]).toMatchObject({ name: 'Milk', quantity: 500, unit: 'ml', location: 'fridge', opened: true });
    expect(r.items[1]).toMatchObject({ unit: 'piece', location: undefined, daysUntilExpiry: 13 });
    expect(r.items[2]).toMatchObject({ quantity: 1, unit: undefined });
    expect(r.items[3].unit).toBe('pack');
  });
  it('fails (repair) when no row is usable', () => {
    expect(aiParseSchema.safeParse({ items: [{ quantity: 1 }] }).success).toBe(false);
  });
  it('keeps unit / location / expiry optional in the model contract', () => {
    expect(describeSchema(aiParseSchema)).toMatch(/unit\?: .*location\?: .*opened\?: .*daysUntilExpiry\?:/);
  });
});

describe('dietary AiLabelSchema', () => {
  it('maps allergen words, caps evidence at 120 chars, reads percent / quoted confidences, drops unknown allergens', () => {
    const quote = 'Hydrolysed Groundnut Protein ' + 'x'.repeat(200);
    const r = AiLabelSchema.parse({
      findings: [
        { allergen: 'wheat', kind: 'contains', evidence: 'Wheat Flour', confidence: '0.9' },
        { allergen: 'Dairy', kind: 'may contain traces', evidence: 'may contain milk', confidence: 80 },
        { allergen: 'groundnut', kind: 'contains', evidence: quote, confidence: 0.95 },
        { allergen: 'pixie dust', kind: 'contains', evidence: 'magic', confidence: 1 },
        { allergen: 'soy', kind: 'contains', evidence: '', confidence: 1 },
      ],
      unclearIngredients: ['E999', 3],
    });
    expect(r.findings.map((f) => f.allergen)).toEqual(['gluten', 'milk', 'peanuts']);
    expect(r.findings[0].confidence).toBeCloseTo(0.9);
    expect(r.findings[1]).toMatchObject({ kind: 'may_contain', confidence: 0.8 });
    expect(r.findings[2].evidence.length).toBe(120);
    expect(r.unclearIngredients).toEqual(['E999', '3']);
    expect(r.notes).toBeUndefined();
  });
  it('a truncated quote is still a substring of the label, so the grounding check keeps the finding', () => {
    const label = 'Contains ' + 'Hydrolysed Groundnut Protein, '.repeat(8);
    const r = AiLabelSchema.parse({ findings: [{ allergen: 'peanuts', kind: 'contains', evidence: label, confidence: 0.9 }] });
    const merged = mergeAiFindings([], r.findings, label);
    expect(merged.added).toBe(1);
    expect(merged.dropped).toBe(0);
  });
  it('fails when every finding is unusable, and accepts an empty list', () => {
    expect(AiLabelSchema.safeParse({ findings: [{ allergen: 'nope', evidence: 'x' }] }).success).toBe(false);
    expect(AiLabelSchema.parse({ findings: [] }).unclearIngredients).toEqual([]);
  });
});

describe('shopping-list suggestionsSchema', () => {
  it('trims a long reason, reads a quoted confidence and drops a bad row', () => {
    const r = suggestionsSchema.parse({
      suggestions: [{ name: 'Lemon', reason: 'r'.repeat(300), confidence: '0.8' }, { name: 'X', reason: 'too short a name' }, { name: 'Curd', reason: 'for raita' }],
    });
    expect(r.suggestions).toHaveLength(2);
    expect(r.suggestions[0].reason).toHaveLength(140);
    expect(r.suggestions[0].confidence).toBe(0.8);
    expect(r.suggestions[1].confidence).toBe(0.6);
  });
});

describe('meal-planner aiPlanSchema aliases', () => {
  it('normalises R12 / "r3 - Paneer Tikka" but still rejects strings without an rN alias', () => {
    const ok = aiPlanSchema.parse({
      themeTitle: 't'.repeat(120),
      rationale: 'r',
      days: [{ day: 0, breakfast: 'R12', lunch: 'r3 - Paneer Tikka', dinner: null }],
      tips: ['a', 5],
    });
    expect(ok.days[0]).toMatchObject({ breakfast: 'r12', lunch: 'r3', dinner: null });
    expect(ok.themeTitle).toHaveLength(80);
    expect(ok.tips).toEqual(['a']);
    expect(aiPlanSchema.safeParse({ themeTitle: 't', rationale: 'r', days: [{ day: 0, lunch: 'recipe-id-123' }] }).success).toBe(false);
  });
});

describe('substitutions schemas', () => {
  const sub = (over: Record<string, unknown> = {}) => ({
    name: 'Lemon juice',
    ratio: 1,
    notes: 'tangy',
    contexts: ['cooking'],
    flavourImpact: 1,
    textureImpact: 0,
    allergens: [],
    vegan: true,
    vegetarian: true,
    glutenFree: true,
    dairyFree: true,
    nutFree: true,
    ...over,
  });
  it('normalises quoted ratios, unknown contexts, allergen synonyms and string booleans', () => {
    const r = SuggestSchema.parse({
      canonical: 'Kokum',
      substitutes: [
        sub({ ratio: '1.5', contexts: ['marinade', 'Cooking'], allergens: ['wheat', 'Tree nuts', 'bogus'], vegan: 'true', flavourImpact: 2.6, textureImpact: 7 }),
        sub({ name: 'Tamarind', ratio: '1:1', contexts: 'frying, raw' }),
        sub({ name: 'Mystery', contexts: ['teleport'] }),
      ],
    });
    expect(r.substitutes[0]).toMatchObject({ ratio: 1.5, contexts: ['cooking'], allergens: ['gluten', 'tree_nuts'], vegan: true, flavourImpact: 3, textureImpact: 3 });
    expect(r.substitutes[1]).toMatchObject({ ratio: 1, contexts: ['frying', 'raw'] });
    expect(r.substitutes[2].contexts).toEqual(['baking', 'cooking', 'raw', 'frying']);
  });
  it('never guesses a safety flag or a ratio: such rows are dropped, and the reply fails when none survive', () => {
    const noFlag = sub({ name: 'NoFlag' });
    delete (noFlag as Record<string, unknown>).nutFree;
    const r = SuggestSchema.parse({ substitutes: [noFlag, sub({ name: 'WildRatio', ratio: 9 }), sub({ name: 'Good' })] });
    expect(r.substitutes.map((s) => s.name)).toEqual(['Good']);
    expect(SuggestSchema.safeParse({ substitutes: [noFlag] }).success).toBe(false);
    expect(SuggestSchema.safeParse({ substitutes: [] }).success).toBe(false);
  });
  it('explain: string ids, wordy text and extra bullets are normalised, not rejected', () => {
    const r = ExplainSchema.parse({
      items: [{ id: '1', why: 'w'.repeat(500), science: ['a', 'b', 'c', 'd', 'e', 5], tips: ['t1', 't2', 't3', 't4'] }, { id: 'one', why: 'bad id' }],
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0].id).toBe(1);
    expect(r.items[0].why).toHaveLength(400);
    expect(r.items[0].science).toHaveLength(4);
    expect(r.items[0].tips).toHaveLength(3);
  });
});

describe('allergenIdFromWord', () => {
  it('maps ids and common aliases, and returns undefined for non-allergens', () => {
    expect(allergenIdFromWord('peanuts')).toBe('peanuts');
    expect(allergenIdFromWord('Tree-Nuts')).toBe('tree_nuts');
    expect(allergenIdFromWord('Soya')).toBe('soy');
    expect(allergenIdFromWord('shellfish')).toBe('crustaceans');
    expect(allergenIdFromWord('sulfites')).toBe('sulphites');
    expect(allergenIdFromWord('chocolate')).toBeUndefined();
    expect(allergenIdFromWord(null)).toBeUndefined();
  });
});
