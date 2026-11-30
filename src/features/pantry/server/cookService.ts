/** "I cooked this": preview (dryRun) or apply a FIFO deduction of the recipe's ingredients from the pantry. Server only. */
import { ApiError } from '@/lib/api';
import { Recipe } from '@/models/Recipe';
import { planDeduction, type CookPlan } from '../lib/cook';
import { loadActiveItems, toMatchItem, toMatchRecipe } from './matchService';
import { resolveItem } from './pantryService';

export interface CookResult extends CookPlan {
  dryRun: boolean;
  applied: { itemId: string; itemName: string; quantity: number; unit: string; rescued: boolean; valueInr: number }[];
}

export async function cookRecipe(
  userId: string,
  opts: { recipeId: string; servings?: number; dryRun: boolean },
  now: Date = new Date()
): Promise<CookResult> {
  const recipe = await Recipe.findById(opts.recipeId).select('title image category servings prepTime cookTime ingredients allergens dietTags').lean();
  if (!recipe) throw new ApiError(404, 'Recipe not found');
  const items = await loadActiveItems(userId);
  const plan = planDeduction(toMatchRecipe(recipe), items.map(toMatchItem), opts.servings, now);
  const result: CookResult = { ...plan, dryRun: opts.dryRun, applied: [] };
  if (opts.dryRun) return result;

  // Sequential on purpose: each resolve is individually atomic and splits partially used items.
  for (const d of plan.deductions) {
    try {
      const r = await resolveItem(userId, d.itemId, { outcome: 'consumed', quantity: d.quantity }, now);
      result.applied.push({ itemId: d.itemId, itemName: d.itemName, quantity: d.quantity, unit: d.unit, rescued: r.impact.rescued, valueInr: r.impact.valueInr });
    } catch (err) {
      // stock changed under us (another tab): report it as skipped instead of failing the whole cook
      if (err instanceof ApiError && (err.status === 409 || err.status === 400)) plan.skipped.push({ ingredient: d.ingredient, reason: 'unknown_stock_weight' });
      else throw err;
    }
  }
  return result;
}
