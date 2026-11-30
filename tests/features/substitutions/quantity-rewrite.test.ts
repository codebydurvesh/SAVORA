import { describe, expect, it } from 'vitest';
import { asMuch, ingredientLine, ratioLabel, scaleSubstituteQuantity, scaleText } from '@/features/substitutions/lib/quantity';
import { rewriteSteps } from '@/features/substitutions/lib/rewriteSteps';

const FLAX = { ratio: 1, per: '1 tbsp ground flaxseed + 3 tbsp water' };

describe('scaleText', () => {
  it('multiplies every number, including fractions and mixed numbers', () => {
    expect(scaleText('1 tbsp ground flaxseed + 3 tbsp water', 2)).toBe('2 tbsp ground flaxseed + 6 tbsp water');
    expect(scaleText('1/4 cup unsweetened applesauce', 2)).toBe('1/2 cup unsweetened applesauce');
    expect(scaleText('1 1/2 tsp egg replacer powder + 2 tbsp water', 2)).toBe('3 tsp egg replacer powder + 4 tbsp water');
    expect(scaleText('no numbers here', 3)).toBe('no numbers here');
    expect(scaleText('1 tbsp', 0)).toBe('1 tbsp');
  });
});

describe('scaleSubstituteQuantity', () => {
  it('same-unit ratio scaling', () => {
    expect(scaleSubstituteQuantity('1 cup', { ratio: 0.75 }).qty).toBe('3/4 cup');
    expect(scaleSubstituteQuantity('2 cups', { ratio: 0.5 }).qty).toBe('1 cup');
    expect(scaleSubstituteQuantity('100g', { ratio: 0.8 }).qty).toMatch(/^80\s?g$/);
    expect(scaleSubstituteQuantity('4 tbsp melted', { ratio: 0.5 }).qty).toBe('2 tbsp melted');
  });

  it('counted original + per: 2 eggs become 2 tbsp flax + 6 tbsp water', () => {
    const r = scaleSubstituteQuantity('2 large', FLAX);
    expect(r).toMatchObject({ qty: '2 tbsp ground flaxseed + 6 tbsp water', usedPer: true, count: 2 });
    expect(scaleSubstituteQuantity('3', FLAX).qty).toBe('3 tbsp ground flaxseed + 9 tbsp water');
    expect(scaleSubstituteQuantity('1 egg', FLAX).qty).toBe('1 tbsp ground flaxseed + 3 tbsp water');
  });

  it('per edge but a weight / volume original: estimates the count from the food piece weight, else 1', () => {
    const food = { gramsPerUnit: { piece: 50 } } as never;
    expect(scaleSubstituteQuantity('100g', FLAX, food).qty).toBe('2 tbsp ground flaxseed + 6 tbsp water');
    expect(scaleSubstituteQuantity('100g', FLAX).qty).toBe('1 tbsp ground flaxseed + 3 tbsp water');
  });

  it('quantities without an amount pass through unchanged (or use per)', () => {
    expect(scaleSubstituteQuantity('to taste', { ratio: 0.5 }).qty).toBe('to taste');
    expect(scaleSubstituteQuantity('for topping', { ratio: 2 }).qty).toBe('for topping');
    expect(scaleSubstituteQuantity('', { ratio: 2 }).qty).toBe('');
    expect(scaleSubstituteQuantity('to taste', FLAX).qty).toBe(FLAX.per);
  });

  it('a can counts as a count unit', () => {
    expect(scaleSubstituteQuantity('1 can drained', { ratio: 1, per: '1/2 cup canned chopped tomatoes' }).qty).toBe('1/2 cup canned chopped tomatoes');
  });
});

describe('labels and ingredient lines', () => {
  it('ratioLabel / asMuch', () => {
    expect(ratioLabel({ ratio: 1 })).toBe('1 : 1');
    expect(ratioLabel({ ratio: 0.75 })).toBe('1 : 3/4');
    expect(ratioLabel({ ratio: 2 })).toBe('1 : 2');
    expect(ratioLabel(FLAX)).toBe('per 1: 1 tbsp ground flaxseed + 3 tbsp water');
    expect(asMuch(1)).toBe('the same amount');
    expect(asMuch(0.5)).toBe('1/2 as much');
    expect(asMuch(2)).toBe('2x as much');
  });

  it('ingredientLine writes a per swap as a real ingredient (never as "flax egg", which reads as egg)', () => {
    const scaled = scaleSubstituteQuantity('2 large', FLAX);
    const line = ingredientLine({ name: 'Flax egg', listName: 'Ground flaxseed' }, scaled, FLAX);
    expect(line).toEqual({ name: 'Ground flaxseed', quantity: '2 tbsp (+ 6 tbsp water)' });
    const plain = ingredientLine({ name: 'Ghee' }, scaleSubstituteQuantity('1 cup', { ratio: 0.8 }), { ratio: 0.8 } as never);
    expect(plain).toEqual({ name: 'Ghee', quantity: '3/4 cup' });
  });
});

describe('rewriteSteps', () => {
  const steps = [
    { stepNumber: 1, instruction: 'Whisk the milk, Eggs and melted butter together. Butter should be warm.' },
    { stepNumber: 2, instruction: 'Fry in a buttery pan.' },
  ];

  it('replaces whole words only, tolerates plurals and keeps the matched case', () => {
    const out = rewriteSteps(steps, [
      { names: ['milk'], to: 'soy milk' },
      { names: ['egg', 'eggs'], to: 'flax egg' },
      { names: ['butter'], to: 'vegan butter' },
    ]);
    expect(out.steps[0].instruction).toBe('Whisk the soy milk, Flax egg and melted vegan butter together. Vegan butter should be warm.');
    expect(out.steps[1].instruction).toBe('Fry in a buttery pan.'); // "buttery" untouched
    expect(out.rewritten).toBe(4);
  });

  it('does not re-replace inserted text', () => {
    const out = rewriteSteps([{ stepNumber: 1, instruction: 'Add milk and butter.' }], [
      { names: ['milk'], to: 'oat butter milk' },
      { names: ['butter'], to: 'ghee' },
    ]);
    expect(out.steps[0].instruction).toBe('Add oat butter milk and ghee.');
  });

  it('adds scaled preparation steps for composite substitutes and renumbers', () => {
    const out = rewriteSteps(steps, [{ names: ['eggs'], to: 'flax egg', prep: 'Whisk 1 tbsp ground flaxseed with 3 tbsp water.', prepFactor: 2, label: 'Ground flaxseed' }]);
    expect(out.added).toEqual(['Prepare the ground flaxseed: Whisk 2 tbsp ground flaxseed with 6 tbsp water.']);
    expect(out.steps.map((s) => s.stepNumber)).toEqual([1, 2, 3]);
    expect(out.steps[0].instruction).toMatch(/^Prepare the ground flaxseed/);
  });

  it('is safe with regex-special ingredient names and empty swaps', () => {
    expect(() => rewriteSteps(steps, [{ names: ['a.b*(c', '[x]+'], to: 'y' }])).not.toThrow();
    const same = rewriteSteps(steps, []);
    expect(same.rewritten).toBe(0);
    expect(same.steps.map((s) => s.instruction)).toEqual(steps.map((s) => s.instruction));
  });

  it('ignores very short names so common words are not replaced by accident', () => {
    const out = rewriteSteps([{ stepNumber: 1, instruction: 'Add oil to the pan.' }], [{ names: ['oil'], to: 'ghee' }]);
    expect(out.steps[0].instruction).toBe('Add ghee to the pan.');
    const short = rewriteSteps([{ stepNumber: 1, instruction: 'Go on.' }], [{ names: ['go'], to: 'stop' }]);
    expect(short.steps[0].instruction).toBe('Go on.');
  });
});
