import { describe, expect, it } from 'vitest';
import { parseRecipeIngredient, toGrams } from '@/lib/food';
import { approxPieces, convertBase, formatQuantity, formatWithPieces, isLiquid, preferredUnit, toBase } from '@/features/shopping-list/lib/units';
import { FIXTURE_FOODS } from './fixtures';

const food = (id: string) => FIXTURE_FOODS.find((f) => f.id === id)!;

describe('units: friendly formatting', () => {
  it('uses kg / L above 1000 and nice rounding below', () => {
    expect(formatQuantity(1500, 'g')).toBe('1.5 kg');
    expect(formatQuantity(1000, 'ml')).toBe('1 L');
    expect(formatQuantity(997, 'g')).toBe('995 g');
    expect(formatQuantity(42.3, 'g')).toBe('42 g');
    expect(formatQuantity(1, 'piece')).toBe('1 pc');
    expect(formatQuantity(3, 'piece')).toBe('3 pcs');
    expect(formatQuantity(0, 'g')).toBe('0');
  });

  it('adds a piece hint for produce kept in grams', () => {
    expect(approxPieces(480, 'g', food('onion'))).toBe('~4 pcs');
    expect(approxPieces(480, 'g', food('rice'))).toBeNull();
    expect(approxPieces(30, 'g', food('onion'))).toBeNull();
    expect(formatWithPieces(480, 'g', food('onion'))).toBe('480 g (~4 pcs)');
  });
});

describe('units: dimension graph', () => {
  it('keeps liquids in ml, eggs in pieces and everything else in grams', () => {
    expect(isLiquid(food('milk'))).toBe(true);
    expect(isLiquid(food('vegetable_oil'))).toBe(true);
    expect(isLiquid(food('rice'))).toBe(false);
    expect(preferredUnit(food('milk'))).toBe('ml');
    expect(preferredUnit(food('egg'))).toBe('piece');
    expect(preferredUnit(food('onion'))).toBe('g');
    expect(preferredUnit(null)).toBe('piece');
  });

  it('bridges ml <-> g by density and piece <-> g by piece weight', () => {
    const milk = food('milk');
    expect(convertBase(1000, 'ml', 'g', milk)).toBeCloseTo(1030, 5);
    expect(convertBase(1030, 'g', 'ml', milk)).toBeCloseTo(1000, 5);
    expect(convertBase(2, 'piece', 'g', food('egg'))).toBe(100);
    expect(convertBase(100, 'g', 'piece', food('egg'))).toBe(2);
    expect(convertBase(5, 'g', 'g', null)).toBe(5);
  });

  it('refuses impossible bridges (a piece of an unknown food, a piece of something with no piece weight)', () => {
    expect(convertBase(2, 'piece', 'g', null)).toBeNull();
    expect(convertBase(2, 'piece', 'g', food('rice'))).toBeNull();
  });

  it('converts parsed lines using the food library (relationship to toGrams, not constants)', () => {
    const p = parseRecipeIngredient('Onion', '1 cup chopped');
    const b = toBase(p);
    expect(p.food).not.toBeNull();
    expect(b?.unit).toBe('g');
    expect(b?.qty).toBeCloseTo(toGrams(1, 'cup', p.food) as number, 1);
  });

  it('returns null for "to taste" lines and bad factors', () => {
    expect(toBase(parseRecipeIngredient('Salt', 'to taste'))).toBeNull();
    expect(toBase(parseRecipeIngredient('Onion', '2'), 0)).toBeNull();
    expect(toBase(parseRecipeIngredient('Onion', '2'), Number.NaN)).toBeNull();
  });

  it('scales with a factor', () => {
    const p = parseRecipeIngredient('Basmati Rice', '200 g');
    expect(toBase(p, 2.5)?.qty).toBe(500);
  });
});
