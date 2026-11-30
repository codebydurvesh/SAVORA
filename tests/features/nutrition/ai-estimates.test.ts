import { describe, expect, it } from 'vitest';
import { ZERO_NUTRIENTS } from '@/lib/food/nutrients';
import { atwaterCorrect, plausibleNutrients, validateEstimates, type ExpectedLine, type RawAiItem } from '@/features/nutrition/lib/ai-estimates';
import { estimatePrompt } from '@/features/nutrition/lib/prompts';

const good = { ...ZERO_NUTRIENTS, calories: 120, protein: 8, carbs: 10, fat: 5, fiber: 3, sugar: 2, sodium: 30, saturatedFat: 1 };
// 4*8 + 4*10 + 9*5 = 117 -> consistent with 120
const expected: ExpectedLine[] = [
  { index: 1, text: '100 g moringa leaves', knownGrams: 100 },
  { index: 3, text: '2 cups jackfruit seeds', knownGrams: null },
];
const item = (over: Partial<RawAiItem> = {}): RawAiItem => ({ i: 1, name: 'Moringa leaves', grams: 80, per100g: good, confidence: 'high', ...over });

describe('plausibility bounds', () => {
  it('accepts a sane profile', () => expect(plausibleNutrients(good)).toBe(true));
  it('rejects impossible values', () => {
    expect(plausibleNutrients({ ...good, calories: 5000 })).toBe(false);
    expect(plausibleNutrients({ ...good, protein: 90, carbs: 40, fat: 10 })).toBe(false); // P + C + F > 105
    expect(plausibleNutrients({ ...good, sugar: 40 })).toBe(false); // sugar > carbs + 1
    expect(plausibleNutrients({ ...good, saturatedFat: 9 })).toBe(false); // sat fat > fat + 0.5
    expect(plausibleNutrients({ ...good, sodium: -1 })).toBe(false);
    expect(plausibleNutrients({ ...good, fat: NaN })).toBe(false);
  });
});

describe('Atwater consistency', () => {
  it('keeps a consistent calorie figure', () => expect(atwaterCorrect(good).corrected).toBe(false));
  it('re-derives an inconsistent one from the macros', () => {
    const r = atwaterCorrect({ ...good, calories: 400 });
    expect(r.corrected).toBe(true);
    expect(r.nutrients.calories).toBe(117);
  });
});

describe('validateEstimates', () => {
  it('accepts a valid item and overrides the weight with the known grams', () => {
    const { accepted, rejected } = validateEstimates([item({ grams: 5 })], expected);
    expect(rejected).toBe(0);
    expect(accepted[0]).toMatchObject({ index: 1, grams: 100, confidence: 'high' });
  });

  it('downgrades confidence one notch when calories had to be re-derived', () => {
    const { accepted } = validateEstimates([item({ per100g: { ...good, calories: 400 } })], expected);
    expect(accepted[0].confidence).toBe('medium');
    expect(accepted[0].per100g.calories).toBe(117);
    expect(accepted[0].note).toMatch(/re-derived/);
  });

  it('rejects unexpected / duplicate indices, implausible numbers and bad weights', () => {
    const { accepted, rejected } = validateEstimates(
      [
        item({ i: 99 }), // not asked for
        item({ i: 1 }), // ok
        item({ i: 1, name: 'again' }), // duplicate
        item({ i: 3, grams: 0 }), // weight out of range (no known grams)
      ],
      expected
    );
    expect(accepted.map((a) => a.index)).toEqual([1]);
    expect(rejected).toBe(3);
    expect(validateEstimates([item({ per100g: { ...good, calories: 5000 } })], expected).accepted).toHaveLength(0);
  });

  it('sanitises the name and tolerates garbage', () => {
    const { accepted } = validateEstimates([item({ name: '<b>Moringa</b>\u0000 leaves' })], expected);
    expect(accepted[0].name).not.toMatch(/[<>\u0000]/);
    expect(validateEstimates(undefined as never, expected)).toEqual({ accepted: [], rejected: 0 });
  });
});

describe('estimatePrompt', () => {
  it('sends only the line index, text and known grams as JSON data', () => {
    const p = JSON.parse(estimatePrompt(expected));
    expect(p.lines).toEqual([
      { i: 1, text: '100 g moringa leaves', knownGrams: 100 },
      { i: 3, text: '2 cups jackfruit seeds', knownGrams: null },
    ]);
  });
});
