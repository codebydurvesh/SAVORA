import { findFood, getFoodById, type FoodItem } from '@/lib/food';
import { PantryItem } from '@/models/PantryItem';
import { DAY_MS, type Loc, type PantryUnit } from '@/features/pantry/data/constants';
import { addDays, endOfDayIST } from '@/features/pantry/lib/freshness';
import { canonicalise, computeImpact } from '@/features/pantry/lib/quantity';
import { defaultLocation, predictExpiry } from '@/features/pantry/lib/shelfLife';
import type { Outcome, WasteReason } from '@/features/pantry/types';
import type { SeedContext, SeedModule } from '../types';

/**
 * Pantry seed (order 40): gives the demo user a realistic kitchen.
 *  - ~20 ACTIVE items with staggered expiry (one expired, several today / tomorrow / this week, long-life staples) so every tier,
 *    the expiry banner, "Use It Up" and the chef have something to show. The demo user is vegetarian, so no meat or eggs.
 *  - ~30 HISTORY items over 8 weeks (consumed, some rescued; wasted with reasons; two donated) so the insights charts, the waste
 *    score and a 9-day waste-free streak are populated.
 * Idempotent: every doc carries `source: 'seed'`; they are deleted and re-inserted relative to "now" on every run.
 * Dates are relative to now, so the demo always looks current.
 */

interface ActiveSeed {
  name: string;
  qty: number;
  unit: PantryUnit;
  daysLeft: number;
  price: number;
  loc?: Loc;
  opened?: boolean;
  cooked?: boolean;
  foodId?: string;
}

const ACTIVE: ActiveSeed[] = [
  { name: 'Curd', qty: 400, unit: 'g', daysLeft: -1, price: 40 },
  { name: 'Spinach', qty: 1, unit: 'bunch', daysLeft: 0, price: 30 },
  { name: 'Paneer', qty: 200, unit: 'g', daysLeft: 1, price: 90 },
  { name: 'Bread', qty: 1, unit: 'pack', daysLeft: 1, price: 45, loc: 'pantry' },
  { name: 'Leftover Dal', qty: 300, unit: 'g', daysLeft: 1, price: 25, loc: 'fridge', cooked: true, foodId: 'lentils_cooked' },
  { name: 'Tomato', qty: 500, unit: 'g', daysLeft: 2, price: 25 },
  { name: 'Ripe Bananas', qty: 6, unit: 'piece', daysLeft: 2, price: 40, loc: 'pantry', foodId: 'banana' },
  { name: 'Milk', qty: 500, unit: 'ml', daysLeft: 3, price: 30, opened: true },
  { name: 'Capsicum', qty: 3, unit: 'piece', daysLeft: 4, price: 30 },
  { name: 'Tofu', qty: 400, unit: 'g', daysLeft: 5, price: 80, loc: 'fridge' },
  { name: 'Coriander', qty: 1, unit: 'bunch', daysLeft: 6, price: 10 },
  { name: 'Butter', qty: 100, unit: 'g', daysLeft: 9, price: 55 },
  { name: 'Cheese', qty: 200, unit: 'g', daysLeft: 12, price: 120 },
  { name: 'Onion', qty: 2000, unit: 'g', daysLeft: 20, price: 70 },
  { name: 'Potato', qty: 2000, unit: 'g', daysLeft: 45, price: 60 },
  { name: 'Besan', qty: 500, unit: 'g', daysLeft: 150, price: 60, loc: 'pantry' },
  { name: 'Green Peas', qty: 500, unit: 'g', daysLeft: 150, price: 80, loc: 'freezer' },
  { name: 'Rice', qty: 5000, unit: 'g', daysLeft: 120, price: 450 },
  { name: 'Toor Dal', qty: 1000, unit: 'g', daysLeft: 200, price: 160 },
];

interface HistorySeed {
  name: string;
  qty: number;
  unit: PantryUnit;
  price: number;
  daysAgo: number;
  outcome: Outcome;
  /** days to expiry when it was resolved (negative = already expired) */
  daysLeft: number;
  reason?: WasteReason;
}

// 20 consumed (9 rescued), 8 wasted, 2 donated. The last waste event is 9 days ago -> a 9-day waste-free streak.
const HISTORY: HistorySeed[] = [
  { name: 'Spinach', qty: 1, unit: 'bunch', price: 30, daysAgo: 2, outcome: 'consumed', daysLeft: 1 },
  { name: 'Tomato', qty: 500, unit: 'g', price: 25, daysAgo: 3, outcome: 'consumed', daysLeft: 2 },
  { name: 'Milk', qty: 500, unit: 'ml', price: 30, daysAgo: 3, outcome: 'consumed', daysLeft: 0 },
  { name: 'Paneer', qty: 200, unit: 'g', price: 90, daysAgo: 4, outcome: 'consumed', daysLeft: 2 },
  { name: 'Bread', qty: 1, unit: 'pack', price: 45, daysAgo: 5, outcome: 'consumed', daysLeft: 1 },
  { name: 'Onion', qty: 1000, unit: 'g', price: 35, daysAgo: 6, outcome: 'consumed', daysLeft: 12 },
  { name: 'Banana', qty: 6, unit: 'piece', price: 40, daysAgo: 7, outcome: 'consumed', daysLeft: 1 },
  { name: 'Curd', qty: 400, unit: 'g', price: 40, daysAgo: 9, outcome: 'consumed', daysLeft: 6 },
  { name: 'Capsicum', qty: 3, unit: 'piece', price: 30, daysAgo: 9, outcome: 'wasted', daysLeft: -2, reason: 'forgot' },
  { name: 'Potato', qty: 1000, unit: 'g', price: 30, daysAgo: 11, outcome: 'consumed', daysLeft: 30 },
  { name: 'Coriander', qty: 1, unit: 'bunch', price: 10, daysAgo: 12, outcome: 'consumed', daysLeft: 3 },
  { name: 'Rice', qty: 2000, unit: 'g', price: 180, daysAgo: 13, outcome: 'consumed', daysLeft: 90 },
  { name: 'Butter', qty: 100, unit: 'g', price: 55, daysAgo: 14, outcome: 'consumed', daysLeft: 8 },
  { name: 'Spinach', qty: 1, unit: 'bunch', price: 30, daysAgo: 16, outcome: 'wasted', daysLeft: -1, reason: 'expired' },
  { name: 'Tomato', qty: 750, unit: 'g', price: 40, daysAgo: 17, outcome: 'consumed', daysLeft: 2 },
  { name: 'Cheese', qty: 200, unit: 'g', price: 120, daysAgo: 19, outcome: 'consumed', daysLeft: 10 },
  { name: 'Bread', qty: 1, unit: 'pack', price: 45, daysAgo: 21, outcome: 'donated', daysLeft: 2 },
  { name: 'Milk', qty: 1000, unit: 'ml', price: 60, daysAgo: 23, outcome: 'wasted', daysLeft: -2, reason: 'spoiled' },
  { name: 'Paneer', qty: 200, unit: 'g', price: 90, daysAgo: 24, outcome: 'consumed', daysLeft: 3 },
  { name: 'Banana', qty: 6, unit: 'piece', price: 40, daysAgo: 26, outcome: 'consumed', daysLeft: 2 },
  { name: 'Spinach', qty: 2, unit: 'bunch', price: 60, daysAgo: 31, outcome: 'wasted', daysLeft: -3, reason: 'overbought' },
  { name: 'Curd', qty: 400, unit: 'g', price: 40, daysAgo: 33, outcome: 'consumed', daysLeft: 5 },
  { name: 'Onion', qty: 1000, unit: 'g', price: 35, daysAgo: 36, outcome: 'consumed', daysLeft: 15 },
  { name: 'Bread', qty: 1, unit: 'pack', price: 45, daysAgo: 37, outcome: 'wasted', daysLeft: -2, reason: 'forgot' },
  { name: 'Tomato', qty: 1000, unit: 'g', price: 50, daysAgo: 40, outcome: 'wasted', daysLeft: -1, reason: 'overbought' },
  { name: 'Banana', qty: 6, unit: 'piece', price: 40, daysAgo: 44, outcome: 'wasted', daysLeft: -1, reason: 'expired' },
  { name: 'Capsicum', qty: 4, unit: 'piece', price: 40, daysAgo: 47, outcome: 'consumed', daysLeft: 3 },
  { name: 'Milk', qty: 500, unit: 'ml', price: 30, daysAgo: 51, outcome: 'wasted', daysLeft: -2, reason: 'spoiled' },
  { name: 'Paneer', qty: 400, unit: 'g', price: 180, daysAgo: 55, outcome: 'donated', daysLeft: 3 },
  { name: 'Potato', qty: 1000, unit: 'g', price: 30, daysAgo: 58, outcome: 'consumed', daysLeft: 25 },
];

function foodFor(name: string, foodId?: string): FoodItem | null {
  return (foodId ? getFoodById(foodId) : null) ?? findFood(name);
}

export const pantrySeedModule: SeedModule = {
  name: 'pantry',
  order: 40,

  async run(ctx: SeedContext): Promise<string> {
    const demo = ctx.users.demo;
    if (!demo) {
      ctx.log('  skipped: no demo user');
      return 'skipped';
    }
    const now = new Date();
    const user = demo._id;

    const removed = await PantryItem.deleteMany({ user, source: 'seed' });
    if (removed.deletedCount) ctx.log(`  removed ${removed.deletedCount} previous seed items`);

    const docs: Record<string, unknown>[] = [];
    const push = async (data: ConstructorParameters<typeof PantryItem>[0], createdAt: Date): Promise<void> => {
      const doc = new PantryItem(data);
      await doc.validate();
      docs.push({ ...doc.toObject(), createdAt, updatedAt: createdAt });
    };

    for (const a of ACTIVE) {
      const food = foodFor(a.name, a.foodId);
      const category = food?.category ?? 'other';
      const location: Loc = a.loc ?? (a.cooked ? 'fridge' : defaultLocation(food));
      const canon = canonicalise(a.qty, a.unit, food);
      const expiresAt = endOfDayIST(addDays(now, a.daysLeft));
      const base = predictExpiry({ food, category, location, purchasedAt: now, cooked: a.cooked }, now);
      // bought `baseDays` before it expires (but never in the future and never more than 120 days ago)
      const bought = new Date(Math.min(now.getTime(), Math.max(expiresAt.getTime() - base.baseDays * DAY_MS, now.getTime() - 120 * DAY_MS)));
      await push(
        {
          user,
          name: a.name,
          foodId: food?.id,
          quantity: canon.quantity,
          originalQuantity: canon.quantity,
          unit: canon.unit,
          unitGrams: canon.unitGrams,
          category,
          location,
          purchasedAt: bought,
          expiresAt,
          opened: !!a.opened,
          openedAt: a.opened ? addDays(now, -1) : undefined,
          cooked: !!a.cooked,
          price: a.price,
          shelfLifeDays: Math.max(1, Math.ceil((expiresAt.getTime() - bought.getTime()) / DAY_MS)),
          expirySource: 'predicted',
          prediction: { confidence: base.confidence, basis: base.basis, baseDays: base.baseDays },
          source: 'seed',
          status: 'active',
        },
        new Date(Math.max(bought.getTime(), now.getTime() - 5 * DAY_MS))
      );
    }

    for (const h of HISTORY) {
      const food = foodFor(h.name);
      const category = food?.category ?? 'other';
      const canon = canonicalise(h.qty, h.unit, food);
      const resolvedAt = addDays(now, -h.daysAgo);
      const expiresAt = endOfDayIST(addDays(resolvedAt, h.daysLeft));
      const bought = addDays(resolvedAt, -7);
      const base = { quantity: canon.quantity, originalQuantity: canon.quantity, price: h.price, unit: canon.unit, unitGrams: canon.unitGrams, category };
      const impact = computeImpact(base, food, canon.quantity, h.outcome, h.daysLeft);
      await push(
        {
          user,
          name: h.name,
          foodId: food?.id,
          ...base,
          location: defaultLocation(food),
          purchasedAt: bought,
          expiresAt,
          shelfLifeDays: Math.max(1, Math.ceil((expiresAt.getTime() - bought.getTime()) / DAY_MS)),
          expirySource: 'predicted',
          source: 'seed',
          status: h.outcome,
          resolvedAt,
          impact,
          ...(h.outcome === 'consumed' ? { consumedAt: resolvedAt } : {}),
          ...(h.outcome === 'wasted' ? { wastedAt: resolvedAt, wasteReason: h.reason } : {}),
        },
        bought
      );
    }

    // native insert keeps the back-dated createdAt (mongoose timestamps would overwrite it)
    await PantryItem.collection.insertMany(docs);
    return `${ACTIVE.length} active + ${HISTORY.length} history pantry items for ${demo.email}`;
  },
};

export default pantrySeedModule;
