import { describe, expect, it } from 'vitest';
import { buildBatches, compile, eligibility, makeEligibility, pantryGrams, slotAffinity, toPlannerRecipe, type LeanRecipe } from '@/features/meal-planner/lib/pool';
import { makeRecipe, NO_CONSTRAINTS } from './fixtures';

const DAY = 86_400_000;
const lean = (o: Partial<LeanRecipe> = {}): LeanRecipe => ({
  _id: 'abc',
  title: 'Paneer Bhurji',
  category: 'Breakfast',
  servings: 2,
  nutrition: { perServing: { calories: 300, protein: 18 }, coverage: 0.9 },
  estimatedCost: { perServing: 45 },
  ingredients: [
    { name: 'Paneer', foodId: 'paneer', grams: 200 },
    { name: 'Onion', foodId: 'onion', grams: 100 },
    { name: 'Salt', foodId: 'salt', grams: 3 },
  ],
  ...o,
});

describe('toPlannerRecipe', () => {
  it('converts per-serving lines, marks staples, picks the protein food', () => {
    const r = toPlannerRecipe(lean())!;
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0].grams).toBe(100); // 200 g / 2 servings
    expect(r.lines.find((l) => l.foodId === 'salt')?.staple).toBe(true);
    expect(r.proteinFood).toBe('paneer');
    expect(r.lines[0].pricePerG).toBeCloseTo(0.4, 5); // paneer 40 per 100 g
    expect(r.grossPS).toBe(45);
  });

  it('strict mode rejects unenriched / low-coverage recipes; lenient keeps them', () => {
    expect(toPlannerRecipe(lean({ nutrition: { perServing: { calories: 300 }, coverage: 0.3 } }))).toBeNull();
    expect(toPlannerRecipe(lean({ estimatedCost: { perServing: 0 } }))).toBeNull();
    expect(toPlannerRecipe(lean({ nutrition: null }))).toBeNull();
    expect(toPlannerRecipe(lean({ nutrition: null }), false)).not.toBeNull();
  });
});

describe('hard constraints', () => {
  const breakfast = makeRecipe({ id: 'b', category: 'Breakfast', dietTags: ['vegetarian'], allergens: ['milk'], ingredientNames: ['Mushroom curry'] });

  it('allergen, diet, dislikes, skill, cook time, slot', () => {
    const base = { ...NO_CONSTRAINTS };
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Balanced', base))).toBe(1);
    expect(eligibility(breakfast, 'dinner', makeEligibility('Balanced', base))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Balanced', { ...base, allergens: ['milk'] }))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Balanced', { ...base, dietType: 'vegan' }))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Vegan', base))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Keto', base))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Balanced', { ...base, dislikes: ['mushroom'] }))).toBe(0);
    expect(eligibility(breakfast, 'breakfast', makeEligibility('Balanced', { ...base, dislikes: ['mush'] }))).toBe(1); // whole words only
    const hard = makeRecipe({ id: 'h', category: 'Dinner', difficulty: 'Hard', minutes: 90 });
    expect(eligibility(hard, 'dinner', makeEligibility('Balanced', base, 'beginner'))).toBe(0);
    expect(eligibility(hard, 'dinner', makeEligibility('Balanced', base, 'advanced'))).toBe(1);
    expect(eligibility(hard, 'dinner', makeEligibility('Balanced', { ...base, maxCookMinutes: 45 }))).toBe(0);
  });

  it('keto accepts the keto tag or the legacy Keto label; vegan needs the tag', () => {
    const keto = makeRecipe({ id: 'k', category: 'Dinner', dietTags: ['keto'] });
    const legacy = makeRecipe({ id: 'l', category: 'Dinner', dietTags: [], legacyDiet: 'Keto' });
    expect(eligibility(keto, 'dinner', makeEligibility('Keto', NO_CONSTRAINTS))).toBe(1);
    expect(eligibility(legacy, 'dinner', makeEligibility('Keto', NO_CONSTRAINTS))).toBe(1);
    const labelOnlyVegan = makeRecipe({ id: 'v', category: 'Dinner', dietTags: ['vegetarian'], legacyDiet: 'Vegan' });
    expect(eligibility(labelOnlyVegan, 'dinner', makeEligibility('Vegan', NO_CONSTRAINTS))).toBe(0);
  });

  it('slot affinity stretches across lunch/dinner and snack categories', () => {
    expect(slotAffinity(makeRecipe({ id: 'a', category: 'Lunch' }), 'dinner')).toBe(0.8);
    expect(slotAffinity(makeRecipe({ id: 'a', category: 'Dessert' }), 'snack')).toBe(0.6);
    expect(slotAffinity(makeRecipe({ id: 'a', category: 'Dessert' }), 'lunch')).toBe(0);
  });
});

describe('pantry batches', () => {
  const weekStart = Date.UTC(2026, 11, 7); // Monday
  const now = weekStart - 2 * DAY;

  it('converts units per the pantry contract', () => {
    expect(pantryGrams({ name: 'Paneer', quantity: 2, unit: 'pack', unitGrams: 200 }, null)).toBe(400);
    expect(pantryGrams({ name: 'x', quantity: 500, unit: 'g' }, null)).toBe(500);
    expect(pantryGrams({ name: 'x', quantity: 1, unit: 'kg' }, null)).toBe(1000);
    expect(pantryGrams({ name: 'x', quantity: 3, unit: 'pack' }, null)).toBeNull();
    expect(pantryGrams({ name: 'x', quantity: 0, unit: 'g' }, null)).toBeNull();
  });

  it('skips expired / consumed / unknown foods and sorts by expiry (FEFO)', () => {
    const rows = [
      { name: 'Paneer', foodId: 'paneer', quantity: 200, unit: 'g', expiresAt: new Date(weekStart + 5 * DAY) },
      { name: 'Paneer', foodId: 'paneer', quantity: 100, unit: 'g', expiresAt: new Date(weekStart + 2 * DAY) },
      { name: 'Onion', foodId: 'onion', quantity: 500, unit: 'g', expiresAt: new Date(now - DAY) }, // already expired
      { name: 'Tomato', foodId: 'tomato', quantity: 500, unit: 'g', status: 'consumed', expiresAt: new Date(weekStart + 5 * DAY) },
      { name: 'Unobtainium', quantity: 5, unit: 'g' },
    ];
    const batches = buildBatches(rows, weekStart, now);
    expect(batches.map((b) => [b.foodId, b.expiryDay])).toEqual([
      ['paneer', 2],
      ['paneer', 5],
    ]);
    expect(batches[0].urgency).toBe(3);
  });

  it('compile builds CSR arrays and a per-food batch index', () => {
    const r = toPlannerRecipe(lean())!;
    const c = compile([r], buildBatches([{ name: 'Paneer', foodId: 'paneer', quantity: 150, unit: 'g', expiresAt: new Date(weekStart + 3 * DAY) }], weekStart, now));
    expect(c.R).toBe(1);
    expect(c.lineStart[1]).toBe(3);
    expect(c.B).toBe(1);
    const f = c.foodIds.indexOf('paneer');
    expect(c.bStart[f + 1] - c.bStart[f]).toBe(1);
    expect(c.bGrams[0]).toBe(150);
  });
});
