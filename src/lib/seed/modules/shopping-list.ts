import { Types } from 'mongoose';
import { addItemToList, createList, generateList, patchItem } from '@/features/shopping-list/server/service';
import { Recipe } from '@/models/Recipe';
import { ShoppingList } from '@/models/ShoppingList';
import type { SeedContext, SeedModule } from '../types';

/**
 * Shopping-list seed (order 70, after pantry 40 and meal-planner 60): three demo lists for the demo user, built
 * through the real engine so they are always schema-valid and pantry-aware.
 *   1. "Weekend Dal & Paneer"   active, ~40% ticked, budget, a note, one AI-suggested item
 *   2. "Last week's groceries"   finished, estimate vs actual (history / accuracy)
 *   3. "Party snacks"            archived
 * Idempotent: seeded lists carry `meta.seed`; an existing seed is kept unless `--force`, then it is rebuilt.
 */

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const MUSHROOM_OR_GOURD = /mushroom|bitter gourd|karela|karele/i;

interface Pick {
  id: string;
  title: string;
}

/** Recipes the (vegetarian, peanut-free, no mushroom / bitter gourd) demo user could actually cook. */
async function pickRecipes(): Promise<Pick[]> {
  const docs = await Recipe.find({ source: 'seed' }).select('title ingredients dietTags allergens').sort({ createdAt: 1 }).lean();
  const ok = docs.filter(
    (r) =>
      (r.dietTags ?? []).includes('vegetarian') &&
      !(r.allergens ?? []).includes('peanuts') &&
      !(r.ingredients ?? []).some((i) => MUSHROOM_OR_GOURD.test(i.name)) &&
      !MUSHROOM_OR_GOURD.test(r.title)
  );
  const preferred = ok.filter((r) => /dal|paneer/i.test(r.title));
  const chosen = [...preferred, ...ok.filter((r) => !preferred.includes(r))];
  return chosen.map((r) => ({ id: String(r._id), title: r.title }));
}

export const shoppingListSeedModule: SeedModule = {
  name: 'shopping-list',
  order: 70,

  async run(ctx: SeedContext): Promise<string> {
    const demo = ctx.users.demo;
    if (!demo) {
      ctx.log('  skipped: no demo user');
      return 'skipped';
    }
    const userId = String(demo._id);
    const existing = await ShoppingList.countDocuments({ user: demo._id, 'meta.seed': true });
    if (existing > 0 && !ctx.force) return `${existing} demo lists already present`;
    if (existing > 0) await ShoppingList.deleteMany({ user: demo._id, 'meta.seed': true });

    const recipes = await pickRecipes();
    if (recipes.length === 0) {
      ctx.log('  skipped: no recipe that passes the demo constraints (vegetarian, no peanuts, no mushroom / bitter gourd)');
      return 'skipped: no matching recipes';
    }
    const mark = (id: string, extra: Record<string, unknown> = {}) =>
      ShoppingList.updateOne({ _id: id }, { $set: { 'meta.seed': true, ...extra } }, { timestamps: false });
    let created = 0;

    // 1. active list from up to 3 recipes
    const first = recipes.slice(0, 3);
    const active = await generateList(userId, { source: 'recipes', recipeIds: first.map((r) => r.id), name: 'Weekend Dal & Paneer', budget: 1500, applyPantry: true });
    await mark(active._id);
    const buyable = active.items.filter((i) => !i.inPantry && !i.unquantified);
    const tick = buyable.slice(0, Math.max(1, Math.round(buyable.length * 0.4)));
    if (tick.length) {
      await ShoppingList.updateOne({ _id: active._id }, { $set: { 'items.$[el].checked': true } }, { arrayFilters: [{ 'el._id': { $in: tick.map((t) => new Types.ObjectId(t._id)) } }], timestamps: false });
    }
    if (buyable[1]) await patchItem(userId, active._id, buyable[1]._id, { notes: 'Get the fresh ones from the corner shop' });
    await addItemToList(userId, active._id, { name: 'Kasuri methi', addedBy: 'ai', notes: 'Finishes paneer gravies' });
    created += 1;

    // 2. a finished trip with the real amount paid
    const rest = recipes.filter((r) => !first.includes(r));
    const past = (rest.length ? rest : recipes).slice(0, 2);
    const done = await generateList(userId, { source: 'recipes', recipeIds: past.map((r) => r.id), name: "Last week's groceries", budget: 1200, applyPantry: false });
    const when = daysAgo(6);
    await mark(done._id, {
      status: 'completed',
      completedAt: when,
      actualTotal: Math.round(done.totals.estimatedCost * 0.93),
      'items.$[].checked': true,
      'items.$[].movedToPantry': true,
      createdAt: daysAgo(7),
      updatedAt: when,
    });
    created += 1;

    // 3. an archived manual list
    const party = await createList(userId, 'Party snacks', 800);
    for (const text of ['500 g paneer', '1 kg potatoes', '6 lemons']) await addItemToList(userId, party._id, { text });
    await mark(party._id, { status: 'archived', createdAt: daysAgo(30), updatedAt: daysAgo(21) });
    created += 1;

    return `${created} demo lists (${active.items.length} + ${done.items.length} + 3 items)`;
  },
};

export default shoppingListSeedModule;
