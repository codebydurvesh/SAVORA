import { describe, expect, it } from 'vitest';
import { isOptionalLine, MAX_LINE_CHARS, MAX_LINES, splitIngredientText } from '@/features/nutrition/lib/ingredient-text';

describe('splitIngredientText', () => {
  it('treats newline separated text as authoritative', () => {
    expect(splitIngredientText('2 eggs\n1 cup milk, whole\n100 g flour')).toEqual(['2 eggs', '1 cup milk, whole', '100 g flour']);
  });

  it('splits a single-line list only where the next segment starts with a quantity', () => {
    expect(splitIngredientText('2 eggs, 1 cup milk, 100g flour')).toEqual(['2 eggs', '1 cup milk', '100g flour']);
    expect(splitIngredientText('1 cup onions, finely chopped')).toEqual(['1 cup onions, finely chopped']);
    expect(splitIngredientText('2 eggs and 1 cup milk; a pinch of salt')).toEqual(['2 eggs', '1 cup milk', 'a pinch of salt']);
  });

  it('strips bullets, numbering and drops section headers / blank lines', () => {
    expect(splitIngredientText('For the sauce:\n- 2 tbsp soy sauce\n1) 1 tsp sugar\n\nINGREDIENTS')).toEqual(['2 tbsp soy sauce', '1 tsp sugar']);
  });

  it('caps the number of lines and the line length', () => {
    const many = Array.from({ length: 100 }, (_, i) => `${i + 1} g rice`).join('\n');
    expect(splitIngredientText(many)).toHaveLength(MAX_LINES);
    const long = splitIngredientText(`1 cup ${'x'.repeat(500)}`)[0];
    expect(long.length).toBeLessThanOrEqual(MAX_LINE_CHARS);
  });

  it('removes control characters and tolerates garbage input', () => {
    expect(splitIngredientText('2 eggs\u0000\u0007\n3 g salt')).toEqual(['2 eggs', '3 g salt']);
    expect(splitIngredientText(undefined as never)).toEqual([]);
    expect(splitIngredientText('')).toEqual([]);
  });

  it('detects optional / garnish lines', () => {
    expect(isOptionalLine('coriander (optional)')).toBe(true);
    expect(isOptionalLine('lemon wedges for garnish')).toBe(true);
    expect(isOptionalLine('2 cups rice')).toBe(false);
  });
});
