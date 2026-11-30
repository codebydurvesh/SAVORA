import { describe, expect, it } from 'vitest';
import { findFood } from '@/lib/food';
import { addDays, endOfDayIST } from '@/features/pantry/lib/freshness';
import { buildPantryIndex, matchRecipe, passesProfile, rankRecipes, TopK, type MatchItem, type MatchOptions, type MatchRecipe } from '@/features/pantry/lib/matcher';
import { canonicalise } from '@/features/pantry/lib/quantity';

const NOW = new Date('2026-03-10T06:30:00Z');
const OPTS: MatchOptions = { limit: 12, maxMissing: 3, assumeStaples: true, respectProfile: false };

let seq = 0;
function item(name: string, qty: number, unit: 'g' | 'ml' | 'piece' | 'bunch' | 'pack', daysLeft: number, price = 60): MatchItem {
  const food = findFood(name);
  const canon = canonicalise(qty, unit, food);
  return {
    id: `item${++seq}`,
    name,
    foodId: food?.id,
    category: food?.category,
    quantity: canon.quantity,
    originalQuantity: canon.quantity,
    unit: canon.unit,
    unitGrams: canon.unitGrams,
    price,
    expiresAt: endOfDayIST(addDays(NOW, daysLeft)),
  };
}

function recipe(title: string, ings: [string, string][], extra: Partial<MatchRecipe> = {}): MatchRecipe {
  return {
    id: `r-${title}`,
    title,
    servings: 2,
    prepTime: 10,
    cookTime: 20,
    ingredients: ings.map(([name, quantity]) => ({ name, quantity })),
    ...extra,
  };
}

describe('matchRecipe coverage', () => {
  it('is quantity aware: 100 g of a 500 g need is "insufficient", 300 g is matched but needs more', () => {
    const r = recipe('Paneer dish', [['Paneer', '500 g'], ['Onion', '100 g']]);
    const small = buildPantryIndex([item('Paneer', 100, 'g', 5), item('Onion', 500, 'g', 20)], NOW);
    const a = matchRecipe(r, small, OPTS)!;
    expect(a.match.missing).toEqual([{ ingredient: 'Paneer', reason: 'insufficient' }]);
    expect(a.match.haveCount).toBe(1);

    const mid = buildPantryIndex([item('Paneer', 300, 'g', 5), item('Onion', 500, 'g', 20)], NOW);
    const b = matchRecipe(r, mid, OPTS)!;
    expect(b.match.missing).toHaveLength(0);
    expect(b.match.matched.find((m) => m.ingredient === 'Paneer')?.needMore).toBe(true);
    expect(b.match.coveragePct).toBeGreaterThan(a.match.coveragePct);

    const full = buildPantryIndex([item('Paneer', 600, 'g', 5), item('Onion', 500, 'g', 20)], NOW);
    expect(matchRecipe(r, full, OPTS)!.match.coveragePct).toBe(100);
  });

  it('sums stock across batches of the same food', () => {
    const r = recipe('Tomato curry', [['Tomato', '600 g'], ['Onion', '100 g']]);
    const idx = buildPantryIndex([item('Tomato', 300, 'g', 2), item('Tomato', 300, 'g', 6), item('Onion', 200, 'g', 20)], NOW);
    expect(matchRecipe(r, idx, OPTS)!.match.coveragePct).toBe(100);
  });

  it('ignores staples when assumeStaples is on (not counted either way)', () => {
    const r = recipe('Simple', [['Paneer', '200 g'], ['Salt', 'to taste'], ['Water', '1 cup'], ['Black pepper', '1 tsp']]);
    const idx = buildPantryIndex([item('Paneer', 300, 'g', 3)], NOW);
    const m = matchRecipe(r, idx, OPTS)!.match;
    expect(m.stapleCount).toBe(3);
    expect(m.totalCount).toBe(1);
    expect(m.missing).toHaveLength(0);
    const strict = matchRecipe(r, idx, { ...OPTS, assumeStaples: false })!.match;
    expect(strict.totalCount).toBe(4);
  });

  it('reports an EXPIRED pantry item as "expired", never as available stock', () => {
    const r = recipe('Saag', [['Spinach', '200 g'], ['Onion', '100 g']]);
    const idx = buildPantryIndex([item('Spinach', 300, 'g', -1), item('Onion', 300, 'g', 20)], NOW);
    const m = matchRecipe(r, idx, OPTS)!.match;
    expect(m.missing).toEqual([{ ingredient: 'Spinach', reason: 'expired' }]);
    expect(m.matched.map((x) => x.ingredient)).toEqual(['Onion']);
  });

  it('falls back to parsing the quantity text when foodId and grams are absent, and matches by name tokens', () => {
    const r = recipe('Bhurji', [['Paneer', '200 g']]);
    const idx = buildPantryIndex([{ ...item('Paneer', 250, 'g', 3), foodId: undefined }], NOW);
    expect(matchRecipe(r, idx, OPTS)!.match.haveCount).toBe(1);
  });

  it('returns null when nothing overlaps or too much is missing, but never filters in force mode', () => {
    const r = recipe('Far away', [['Salmon', '300 g'], ['Asparagus', '100 g'], ['Lemon', '1'], ['Olive oil', '2 tbsp'], ['Parmesan', '30 g']]);
    const idx = buildPantryIndex([item('Onion', 300, 'g', 20)], NOW);
    expect(matchRecipe(r, idx, OPTS)).toBeNull();
    const forced = matchRecipe(r, idx, OPTS, 1, true)!;
    expect(forced.match.haveCount).toBe(0);
    expect(forced.match.missing.length).toBeGreaterThan(0);
  });

  it('enforces maxMissing', () => {
    const r = recipe('Needs four', [['Paneer', '200 g'], ['Salmon', '300 g'], ['Asparagus', '100 g'], ['Parmesan', '30 g'], ['Kale', '50 g']]);
    const idx = buildPantryIndex([item('Paneer', 300, 'g', 5)], NOW);
    expect(matchRecipe(r, idx, { ...OPTS, maxMissing: 3 })).toBeNull();
    expect(matchRecipe(r, idx, { ...OPTS, maxMissing: 4 })).not.toBeNull();
  });
});

describe('ranking: urgency-weighted rescue', () => {
  const A = recipe('Spinach sabzi', [['Spinach', '200 g'], ['Onion', '100 g']]);
  const B = recipe('Potato sabzi', [['Potato', '200 g'], ['Onion', '100 g']]);

  it('a recipe using the item expiring TOMORROW outranks one using an item expiring in 6 days at equal coverage', () => {
    const items = [item('Spinach', 300, 'g', 1), item('Potato', 300, 'g', 6), item('Onion', 500, 'g', 20)];
    const res = rankRecipes(items, [B, A], OPTS, NOW);
    expect(res.mode).toBe('rescue');
    expect(res.recipes.map((r) => r.title)).toEqual(['Spinach sabzi', 'Potato sabzi']);
    expect(res.recipes[0].score).toBeGreaterThan(res.recipes[1].score);
    expect(res.recipes[0].rescuedItems.map((r) => r.name)).toEqual(['Spinach']);
    expect(res.recipes[1].rescuedItems).toHaveLength(0); // 6 days out is not inside the 3-day rescue window
    expect(res.basket.map((b) => b.name)[0]).toBe('Spinach');
  });

  it('switches to coverage mode when nothing is expiring: scores stay positive and sensible', () => {
    const items = [item('Spinach', 300, 'g', 30), item('Potato', 300, 'g', 40), item('Onion', 500, 'g', 50)];
    const res = rankRecipes(items, [A, B], OPTS, NOW);
    expect(res.mode).toBe('coverage');
    expect(res.basket).toHaveLength(0);
    for (const r of res.recipes) {
      expect(r.scoreParts.rescue).toBe(0);
      expect(r.score).toBeGreaterThan(80); // full coverage, nothing to buy
      expect(r.score).toBeLessThanOrEqual(100);
    }
  });

  it('breaks ties on fewer missing, then shorter time, then title', () => {
    const items = [item('Onion', 500, 'g', 30)];
    const x = recipe('B quick', [['Onion', '100 g']], { prepTime: 5, cookTime: 5 });
    const y = recipe('A quick', [['Onion', '100 g']], { prepTime: 5, cookTime: 5 });
    const z = recipe('C slow', [['Onion', '100 g']], { prepTime: 40, cookTime: 40 });
    const res = rankRecipes(items, [z, x, y], OPTS, NOW);
    expect(res.recipes.map((r) => r.title)).toEqual(['A quick', 'B quick', 'C slow']);
  });

  it('is deterministic', () => {
    const items = [item('Spinach', 300, 'g', 1), item('Potato', 300, 'g', 2), item('Onion', 500, 'g', 20)];
    const a = rankRecipes(items, [A, B], OPTS, NOW);
    const b = rankRecipes(items, [B, A], OPTS, NOW);
    expect(a.recipes).toEqual(b.recipes);
  });
});

describe('TopK bounded heap', () => {
  it('equals sorting everything and slicing, for several sizes', () => {
    let s = 7;
    const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const data = Array.from({ length: 200 }, () => ({ score: Math.floor(rnd() * 50), id: Math.floor(rnd() * 1e6) }));
    const cmp = (a: { score: number; id: number }, b: { score: number; id: number }) => b.score - a.score || a.id - b.id;
    for (const k of [1, 5, 12, 200, 500]) {
      const heap = new TopK(k, cmp);
      data.forEach((d) => heap.push(d));
      expect(heap.toSorted()).toEqual([...data].sort(cmp).slice(0, k));
    }
  });
});

describe('profile filter', () => {
  const base = recipe('Dish', [['Paneer', '200 g'], ['Mushroom', '100 g']], { allergens: [], dietTags: ['vegetarian'] });
  it('drops allergen, diet and dislike conflicts and unverifiable diets', () => {
    const p = { allergens: ['peanuts'], dietType: 'vegetarian', dislikedIngredients: [] as string[] };
    expect(passesProfile(base, p)).toBe(true);
    expect(passesProfile({ ...base, allergens: ['peanuts'] }, p)).toBe(false);
    expect(passesProfile({ ...base, dietTags: ['vegan'] }, p)).toBe(false);
    expect(passesProfile({ ...base, dietTags: [] }, p)).toBe(false);
    expect(passesProfile(base, { ...p, dislikedIngredients: ['mushroom'] })).toBe(false);
    expect(passesProfile(base, { allergens: [], dietType: 'none', dislikedIngredients: [] })).toBe(true);
    expect(passesProfile(base, null)).toBe(true);
  });

  it('rankRecipes applies it only when respectProfile is on', () => {
    const items = [item('Paneer', 300, 'g', 2), item('Mushroom', 300, 'g', 2)];
    const profile = { allergens: [], dietType: 'vegetarian', dislikedIngredients: ['mushroom'] };
    expect(rankRecipes(items, [base], { ...OPTS, respectProfile: true, profile }, NOW).recipes).toHaveLength(0);
    expect(rankRecipes(items, [base], { ...OPTS, respectProfile: false, profile }, NOW).recipes).toHaveLength(1);
  });
});
