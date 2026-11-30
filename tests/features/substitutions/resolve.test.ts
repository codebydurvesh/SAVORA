import { describe, expect, it } from 'vitest';
import { recipeSeedData } from '@/lib/seed/data/recipes';
import { resolveIngredient, resolveNode, searchNodes } from '@/features/substitutions/lib/graph';
import { INGREDIENT_TEXT_RE, sanitizeLabel, splitAlternatives } from '@/features/substitutions/lib/text';

const ids = (text: string, foodId?: string) => resolveIngredient(text, foodId).nodes.map((n) => n.id);

describe('ingredient resolution', () => {
  it.each([
    ['butter', ['butter']],
    ['2 cups chopped Onions', ['onion']],
    ['Ripe bananas', ['banana']],
    ['Tomatoes', ['tomato']],
    ['maida', ['all-purpose-flour']],
    ['Hing', ['asafoetida']],
    ['Heavy cream', ['cream']],
    ['Greek yogurt', ['yogurt']],
    ['Plain yogurt', ['yogurt']],
    ['Fresh mozzarella', ['mozzarella']],
    ['Parmesan cheese', ['parmesan']],
    ['Large shrimp', ['shrimp']],
    ['Mixed mushrooms', ['mushroom']],
    ['Taco shells', ['taco-shell']],
    ['Sourdough bread', ['bread']],
    ['Ciabatta bread', ['bread']],
    ['Balsamic glaze', ['balsamic']],
    ['Almond milk', ['almond-milk']],
    ['Peanut butter', ['peanut-butter']],
    ['Ripe avocado', ['avocado']],
    ['Tomato puree', ['tomato-puree']],
  ])('"%s" resolves to %j', (text, expected) => {
    expect(ids(text)).toEqual(expected);
  });

  it('splits "X or Y" into alternatives and "X and Y" into parts (messy seed names)', () => {
    const chicken = resolveIngredient('Chicken or tofu');
    expect(chicken.mode).toBe('or');
    expect(chicken.nodes.map((n) => n.id)).toEqual(['chicken-breast', 'tofu']);
    expect(chicken.parts.map((p) => p.text)).toEqual(['Chicken', 'tofu']);
    expect(ids('Pancetta or bacon')).toEqual(['bacon']);
    expect(resolveIngredient('Salt and pepper').mode).toBe('and');
    expect(ids('Salt and pepper')).toEqual(['salt', 'black-pepper']);
    expect(ids('Peas and carrots')).toEqual(['green-peas', 'carrot']);
  });

  it('does not mistake a vague head noun for the ingredient ("cocoa butter" is not butter)', () => {
    expect(ids('Cocoa butter')).toEqual([]);
    expect(ids('Shea butter')).toEqual([]);
  });

  it('returns nothing for empty, vague or absurd input and never throws', () => {
    expect(ids('')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(ids('to taste')).toEqual([]);
    expect(ids('x'.repeat(300))).toEqual([]);
    expect(ids('dragonfruit sorbet')).toEqual([]);
    // @ts-expect-error deliberately wrong type
    expect(resolveIngredient(undefined).nodes).toEqual([]);
  });

  it('uses the enriched foodId when the text alone is not enough', () => {
    expect(ids('Mystery curd cheese', 'paneer')).toEqual(['paneer']);
  });

  it('resolves every ingredient of the 18 seed recipes or knowingly leaves it unresolved', () => {
    const names = new Set(recipeSeedData.flatMap((r) => r.ingredients.map((i) => i.name)));
    let resolved = 0;
    for (const n of names) if (resolveNode(n)) resolved++;
    console.log(`[substitutions] seed ingredient names resolved: ${resolved}/${names.size}`);
    expect(resolved / names.size).toBeGreaterThanOrEqual(0.8);
  });

  it('autocomplete finds graph-only names and prefers exact / prefix matches', () => {
    const names = searchNodes('butt', 8).map((n) => n.name);
    expect(names).toContain('Butter');
    expect(names).toContain('Buttermilk');
    expect(searchNodes('butter', 3)[0].id).toBe('butter');
    expect(searchNodes('', 5)).toEqual([]);
  });
});

describe('text helpers', () => {
  it('splitAlternatives', () => {
    expect(splitAlternatives('Chicken or tofu').parts).toEqual(['Chicken', 'tofu']);
    expect(splitAlternatives('Salt and pepper').kind).toBe('and');
    expect(splitAlternatives('Butter').kind).toBe('none');
  });

  it('INGREDIENT_TEXT_RE accepts normal names and rejects markup', () => {
    expect(INGREDIENT_TEXT_RE.test("Chef's special flour (type 00)")).toBe(true);
    expect(INGREDIENT_TEXT_RE.test('दही')).toBe(true);
    expect(INGREDIENT_TEXT_RE.test('<script>alert(1)</script>')).toBe(false);
    expect(INGREDIENT_TEXT_RE.test('milk; drop table')).toBe(false);
  });

  it('sanitizeLabel strips markup and control characters and caps the length', () => {
    expect(sanitizeLabel('<b>Oat</b> milk {x} $y `z`')).toBe('Oat milk x y z');
    expect(sanitizeLabel('a\u0000b\nc')).toBe('a b c');
    expect(sanitizeLabel('x'.repeat(100), 10)).toHaveLength(10);
    expect(sanitizeLabel(undefined)).toBe('');
  });
});
