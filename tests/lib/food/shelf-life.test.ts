import { describe, expect, it } from 'vitest';
import { adjustForOpened, bestStorageLocation, findFood, getFoodById, getShelfLifeDays, suggestExpiry } from '@/lib/food';

const food = (id: string) => getFoodById(id)!;

describe('getShelfLifeDays', () => {
  it('returns catalogue figures per location', () => {
    expect(getShelfLifeDays(food('onion'), 'pantry')).toBe(30);
    expect(getShelfLifeDays(food('milk'), 'fridge')).toBe(5);
    expect(getShelfLifeDays(food('chicken_breast'), 'freezer')).toBe(270);
  });

  it('returns null for unknown foods or locations the catalogue does not recommend', () => {
    expect(getShelfLifeDays(null, 'fridge')).toBeNull();
    expect(getShelfLifeDays(food('milk'), 'pantry')).toBeNull();
    expect(getShelfLifeDays(findFood('tempeh'), 'pantry')).toBeNull();
  });
});

describe('storage helpers', () => {
  it('picks a sensible default location', () => {
    expect(bestStorageLocation(food('onion'))).toBe('pantry');
    expect(bestStorageLocation(food('rice'))).toBe('pantry');
    expect(bestStorageLocation(food('milk'))).toBe('fridge');
    expect(bestStorageLocation(food('tomato'))).toBe('fridge');
    expect(bestStorageLocation(food('bread'))).toBe('pantry');
    expect(bestStorageLocation(food('mixed_vegetables'))).toBe('freezer');
    expect(bestStorageLocation(null)).toBe('pantry');
  });

  it('shortens shelf life once opened', () => {
    expect(adjustForOpened(30, food('milk'), 'fridge')).toBe(5);
    expect(adjustForOpened(365, food('ketchup'), 'fridge')).toBe(30);
    expect(adjustForOpened(100, food('rice'), 'pantry')).toBe(80);
    expect(adjustForOpened(90, food('milk'), 'freezer')).toBe(90);
  });

  it('suggests an expiry date', () => {
    const bought = new Date('2026-01-01T00:00:00Z');
    expect(suggestExpiry(food('milk'), 'fridge', bought)?.toISOString().slice(0, 10)).toBe('2026-01-06');
    expect(suggestExpiry(food('milk'), 'pantry', bought)).toBeNull();
    expect(suggestExpiry(food('ghee'), 'fridge', bought, true)?.toISOString().slice(0, 10)).toBe('2026-01-06'); // opened dairy: <= 5 days
  });
});
