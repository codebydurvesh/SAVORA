/**
 * "I cooked this": FIFO stock allocation. PURE.
 *
 * For every non-staple ingredient with a known gram need (scaled by servings), take stock from the matching pantry entry in
 * first-expiring-first-out order: sort batches by expiry (O(b log b)), consume greedily, splitting the last batch.
 * Ingredients without a known amount ("to taste") and batches of unknown weight (a pack of unknown size) are NEVER guessed:
 * they are reported in `skipped`. Expired stock is never used. O(m * b log b) overall.
 */
import { buildPantryIndex, findEntry, resolveIngredients, type MatchItem, type MatchRecipe } from './matcher';
import { normalizeName } from '@/lib/food';

export interface Deduction {
  itemId: string;
  itemName: string;
  ingredient: string;
  /** in the item's own unit */
  quantity: number;
  unit: string;
  grams: number;
  daysLeft: number;
  /** the whole batch is used up */
  full: boolean;
}

export interface CookPlan {
  deductions: Deduction[];
  skipped: { ingredient: string; reason: 'unknown_amount' | 'unknown_stock_weight' }[];
  missing: { ingredient: string; reason: 'absent' | 'expired' | 'insufficient'; shortGrams?: number }[];
}

const EPS = 1e-6;

export function planDeduction(recipe: MatchRecipe, items: MatchItem[], servings: number | undefined, now: Date = new Date()): CookPlan {
  const idx = buildPantryIndex(items, now);
  const factor = servings && recipe.servings > 0 ? servings / recipe.servings : 1;
  const plan: CookPlan = { deductions: [], skipped: [], missing: [] };
  const used = new Map<string, number>(); // batch id -> grams already planned (an entry can serve two ingredients)

  for (const ing of resolveIngredients(recipe, factor)) {
    if (ing.staple) continue;
    const toks = new Set(normalizeName(ing.name).split(' ').filter((t) => t.length >= 3));
    const entry = findEntry(idx.live, idx, ing.foodId, ing.name, toks);
    if (!entry) {
      const expired = findEntry(idx.expired, idx, ing.foodId, ing.name, toks);
      plan.missing.push({ ingredient: ing.name, reason: expired ? 'expired' : 'absent' });
      continue;
    }
    if (ing.need == null) {
      plan.skipped.push({ ingredient: ing.name, reason: 'unknown_amount' });
      continue;
    }
    let remaining = ing.need;
    const batches = [...entry.batches].sort((a, b) => a.daysLeft - b.daysLeft);
    let unknownWeight = false;
    for (const b of batches) {
      if (remaining <= EPS) break;
      if (b.grams == null || !b.unitGrams) {
        unknownWeight = true;
        continue;
      }
      const available = b.grams - (used.get(b.id) ?? 0);
      if (available <= EPS) continue;
      const take = Math.min(remaining, available);
      used.set(b.id, (used.get(b.id) ?? 0) + take);
      plan.deductions.push({
        itemId: b.id,
        itemName: b.name,
        ingredient: ing.name,
        quantity: Math.min(b.quantity, Math.round((take / b.unitGrams) * 1000) / 1000),
        unit: b.unit,
        grams: Math.round(take),
        daysLeft: b.daysLeft,
        full: take >= available - EPS && (used.get(b.id) ?? 0) >= b.grams - EPS,
      });
      remaining -= take;
    }
    if (remaining > ing.need * 0.05 + EPS) {
      if (unknownWeight && remaining >= ing.need - EPS) plan.skipped.push({ ingredient: ing.name, reason: 'unknown_stock_weight' });
      else plan.missing.push({ ingredient: ing.name, reason: 'insufficient', shortGrams: Math.round(remaining) });
    }
  }
  return plan;
}
