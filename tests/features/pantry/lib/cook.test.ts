import { describe, expect, it } from 'vitest';
import { findFood } from '@/lib/food';
import { addDays, endOfDayIST } from '@/features/pantry/lib/freshness';
import { planDeduction } from '@/features/pantry/lib/cook';
import type { MatchItem, MatchRecipe } from '@/features/pantry/lib/matcher';
import { canonicalise } from '@/features/pantry/lib/quantity';

const NOW = new Date('2026-03-10T06:30:00Z');
let seq = 0;
function item(name: string, qty: number, unit: 'g' | 'ml' | 'piece' | 'bunch' | 'pack', daysLeft: number): MatchItem {
  const food = findFood(name);
  const c = canonicalise(qty, unit, food);
  return { id: `i${++seq}`, name, foodId: food?.id, quantity: c.quantity, originalQuantity: c.quantity, unit: c.unit, unitGrams: c.unitGrams, price: 50, expiresAt: endOfDayIST(addDays(NOW, daysLeft)) };
}
const recipe = (ings: [string, string][], servings = 2): MatchRecipe => ({
  id: 'r1',
  title: 'Test dish',
  servings,
  prepTime: 5,
  cookTime: 10,
  ingredients: ings.map(([name, quantity]) => ({ name, quantity })),
});

describe('planDeduction (FIFO)', () => {
  it('takes from the batch that expires first, then splits the next one', () => {
    const early = item('Paneer', 100, 'g', 2);
    const late = item('Paneer', 300, 'g', 6);
    const plan = planDeduction(recipe([['Paneer', '250 g']]), [late, early], undefined, NOW);
    expect(plan.deductions.map((d) => [d.itemId, d.quantity, d.full])).toEqual([
      [early.id, 100, true],
      [late.id, 150, false],
    ]);
    expect(plan.missing).toEqual([]);
  });

  it('scales the need by servings (cooking 4 of a 2-serving recipe doubles it)', () => {
    const stock = item('Paneer', 1000, 'g', 5);
    expect(planDeduction(recipe([['Paneer', '200 g']]), [stock], undefined, NOW).deductions[0].quantity).toBe(200);
    expect(planDeduction(recipe([['Paneer', '200 g']]), [stock], 4, NOW).deductions[0].quantity).toBe(400);
    expect(planDeduction(recipe([['Paneer', '200 g']]), [stock], 1, NOW).deductions[0].quantity).toBe(100);
  });

  it('reports a shortfall instead of inventing stock', () => {
    const plan = planDeduction(recipe([['Paneer', '500 g']]), [item('Paneer', 200, 'g', 5)], undefined, NOW);
    expect(plan.deductions[0].quantity).toBe(200);
    expect(plan.missing).toEqual([{ ingredient: 'Paneer', reason: 'insufficient', shortGrams: 300 }]);
  });

  it('never guesses: unknown recipe amounts and packs of unknown weight are skipped', () => {
    const plan = planDeduction(
      recipe([['Paneer', 'to taste'], ['Bread', '2 slices'], ['Onion', '100 g']]),
      [item('Paneer', 300, 'g', 5), item('Bread', 1, 'pack', 2), item('Onion', 500, 'g', 20)],
      undefined,
      NOW
    );
    expect(plan.skipped).toEqual(
      expect.arrayContaining([
        { ingredient: 'Paneer', reason: 'unknown_amount' },
        { ingredient: 'Bread', reason: 'unknown_stock_weight' },
      ])
    );
    expect(plan.deductions.map((d) => d.ingredient)).toEqual(['Onion']);
  });

  it('never uses expired stock and ignores staples', () => {
    const plan = planDeduction(recipe([['Spinach', '200 g'], ['Salt', '1 tsp'], ['Water', '1 cup']]), [item('Spinach', 300, 'g', -1)], undefined, NOW);
    expect(plan.deductions).toEqual([]);
    expect(plan.missing).toEqual([{ ingredient: 'Spinach', reason: 'expired' }]);
  });

  it('two ingredients sharing one entry cannot overdraw the batch', () => {
    const stock = item('Onion', 300, 'g', 10);
    const plan = planDeduction(recipe([['Onion', '200 g'], ['Red onion', '200 g']]), [stock], undefined, NOW);
    const total = plan.deductions.reduce((s, d) => s + d.quantity, 0);
    expect(total).toBeLessThanOrEqual(300);
  });
});
