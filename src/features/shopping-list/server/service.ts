import { Types } from 'mongoose';
import { ApiError, isValidObjectId } from '@/lib/api';
import { bestStorageLocation, getFoodById, getShelfLifeDays } from '@/lib/food';
import { MealPlan } from '@/models/MealPlan';
import { PantryItem, type IPantryItem } from '@/models/PantryItem';
import { ShoppingList, type IShoppingList } from '@/models/ShoppingList';
import { aggregate, collectRecipeRequirements } from '../lib/aggregate';
import { applyRequirements, buildItems, manualRequirement, relinkStore, repriceItem, type BuildCtx } from '../lib/build';
import { defaultEnv } from '../lib/defaultEnv';
import { computeTotals } from '../lib/pricing';
import { cartQuantity, matchStoreItem, storePurchase } from '../lib/storeMatch';
import type { BuiltItem, EngineEnv, StoredItem } from '../lib/types';
import type { ListSummaryDTO, ShoppingListDTO, StorageLocation, StoreMatchDTO, StoreViewDTO } from '../types';
import { toItemDTO, toListDTO, toStoredItem, toSummaryDTO } from './dto';
import { loadPantryStock, loadRecipes, loadStoreIndex, loadStoreIngredients } from './loaders';
import type { GenerateInput } from './schemas';

export const MAX_ACTIVE_LISTS = 30;
export const MAX_ITEMS = 300;
const RETRIES = 3;

export type Lean = IShoppingList & { __v?: number };

/** Malformed ids are the same 404 as ids that are not yours. */
export function assertId(id: string, what = 'Shopping list'): void {
  if (!isValidObjectId(id)) throw new ApiError(404, `${what} not found`);
}

const oid = (id: string) => new Types.ObjectId(id);

export async function loadOwned(userId: string, id: string): Promise<Lean> {
  const doc = (await ShoppingList.findOne({ _id: id, user: userId }).lean()) as unknown as Lean | null;
  if (!doc) throw new ApiError(404, 'Shopping list not found');
  return doc;
}

/** Stored (DB) shape of an engine item. `_id` is only present for existing items. */
function dbItem(it: BuiltItem | StoredItem) {
  const { ...rest } = it as StoredItem;
  if (!rest._id) delete rest._id;
  return rest;
}

function versionFilter(doc: Lean) {
  return doc.__v === undefined ? { __v: { $exists: false } } : { __v: doc.__v };
}

/**
 * Structural write with optimistic concurrency: read, compute the new items, write only if the document is
 * still at the version we read; otherwise retry on fresh data (so we can never overwrite a concurrent
 * check-off, which also bumps `__v`).
 */
async function mutateItems(
  userId: string,
  id: string,
  fn: (doc: Lean) => { items: StoredItem[]; set?: Record<string, unknown> }
): Promise<Lean> {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const doc = await loadOwned(userId, id);
    const { items, set } = fn(doc);
    if (items.length > MAX_ITEMS) throw new ApiError(400, `A list can hold at most ${MAX_ITEMS} items`);
    const res = (await ShoppingList.findOneAndUpdate(
      { _id: id, user: userId, ...versionFilter(doc) },
      { $set: { items: items.map(dbItem), totals: computeTotals(items), ...set }, $inc: { __v: 1 } },
      { new: true }
    ).lean()) as unknown as Lean | null;
    if (res) return res;
  }
  throw new ApiError(409, 'The list was changed by another request. Please try again.');
}

async function assertCapacity(userId: string) {
  const n = await ShoppingList.countDocuments({ user: userId, status: 'active' });
  if (n >= MAX_ACTIVE_LISTS) throw new ApiError(400, `You can have at most ${MAX_ACTIVE_LISTS} active lists. Archive or delete an old one first.`);
}

const dto = (doc: Lean): ShoppingListDTO => toListDTO(doc);

// ------------------------------------------------------------------------------------------------
// Lists
// ------------------------------------------------------------------------------------------------

export async function listLists(userId: string, status: string, limit: number): Promise<ListSummaryDTO[]> {
  const q: Record<string, unknown> = { user: userId };
  if (status !== 'all') q.status = status;
  const docs = (await ShoppingList.find(q).sort({ updatedAt: -1 }).limit(limit).lean()) as unknown as Lean[];
  return docs.map(toSummaryDTO);
}

export async function createList(userId: string, name: string, budget?: number): Promise<ShoppingListDTO> {
  await assertCapacity(userId);
  const doc = await ShoppingList.create({ user: userId, name, budget, source: { type: 'manual' }, items: [], totals: computeTotals([]) });
  return dto(doc.toObject() as unknown as Lean);
}

export async function getList(userId: string, id: string): Promise<ShoppingListDTO> {
  return dto(await loadOwned(userId, id));
}

export async function patchList(
  userId: string,
  id: string,
  patch: { name?: string; budget?: number | null; status?: 'active' | 'completed' | 'archived'; actualTotal?: number | null }
): Promise<ShoppingListDTO> {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};
  if (patch.name !== undefined) $set.name = patch.name;
  if (patch.budget !== undefined) {
    if (patch.budget === null) $unset.budget = '';
    else $set.budget = patch.budget;
  }
  if (patch.actualTotal !== undefined) {
    if (patch.actualTotal === null) $unset.actualTotal = '';
    else $set.actualTotal = patch.actualTotal;
  }
  if (patch.status) {
    $set.status = patch.status;
    if (patch.status === 'completed') $set.completedAt = new Date();
    else $unset.completedAt = '';
  }
  const update: Record<string, unknown> = { $inc: { __v: 1 } };
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  const res = (await ShoppingList.findOneAndUpdate({ _id: id, user: userId }, update, { new: true }).lean()) as unknown as Lean | null;
  if (!res) throw new ApiError(404, 'Shopping list not found');
  return dto(res);
}

export async function deleteList(userId: string, id: string): Promise<void> {
  const r = await ShoppingList.deleteOne({ _id: id, user: userId });
  if (!r.deletedCount) throw new ApiError(404, 'Shopping list not found');
}

export async function duplicateList(userId: string, id: string, opts: { name?: string; uncheckAll: boolean }): Promise<ShoppingListDTO> {
  await assertCapacity(userId);
  const src = await loadOwned(userId, id);
  const items = src.items.map((it) => {
    const { _id, ...rest } = it as typeof it & { _id?: Types.ObjectId };
    void _id;
    return { ...rest, checked: opts.uncheckAll ? false : rest.checked, movedToPantry: false, pantryItem: undefined, purchasedAt: undefined };
  });
  const doc = await ShoppingList.create({
    user: userId,
    name: (opts.name ?? `${src.name} (copy)`).slice(0, 80),
    source: src.source,
    items,
    totals: src.totals,
    budget: src.budget,
    servings: src.servings,
    generation: src.generation,
  });
  return dto(doc.toObject() as unknown as Lean);
}

// ------------------------------------------------------------------------------------------------
// Generate / add recipes
// ------------------------------------------------------------------------------------------------

interface Collected {
  recipes: Awaited<ReturnType<typeof loadRecipes>>;
  servings: Map<string, number>;
  missing: number;
}

function uniq(ids: string[]): string[] {
  return [...new Set(ids)];
}

async function collectForRecipes(ids: string[], servingsIn: Record<string, number> | undefined): Promise<Collected> {
  const recipes = await loadRecipes(uniq(ids));
  if (!recipes.length) throw new ApiError(404, 'Recipe not found');
  const servings = new Map<string, number>();
  for (const r of recipes) servings.set(r.id, servingsIn?.[r.id] ?? r.servings);
  return { recipes, servings, missing: uniq(ids).length - recipes.length };
}

/** Meal plan -> per-recipe servings to cook (repeated recipes summed; custom-title meals skipped). */
async function collectForMealPlan(userId: string, mealPlanId: string) {
  const plan = await MealPlan.findOne({ _id: mealPlanId, user: userId }).lean();
  if (!plan) throw new ApiError(404, 'Meal plan not found');
  const portions = new Map<string, { sum: number; defaults: number }>();
  let skippedMeals = 0;
  for (const day of plan.days ?? []) {
    for (const meal of day.meals ?? []) {
      if (!meal.recipe) {
        skippedMeals += 1;
        continue;
      }
      const id = String(meal.recipe);
      const cur = portions.get(id) ?? { sum: 0, defaults: 0 };
      if (meal.servings > 0) cur.sum += meal.servings;
      else cur.defaults += 1;
      portions.set(id, cur);
    }
  }
  if (!portions.size) throw new ApiError(400, 'This meal plan has no recipes to shop for yet');
  const recipes = await loadRecipes([...portions.keys()]);
  const servings = new Map<string, number>();
  for (const r of recipes) {
    const p = portions.get(r.id);
    servings.set(r.id, (p?.sum ?? 0) + (p?.defaults ?? 0) * r.servings);
  }
  return { plan, recipes, servings, skippedMeals, missing: portions.size - recipes.length };
}

function defaultName(titles: string[]): string {
  const base = `Shopping list: ${titles[0] ?? 'recipes'}${titles.length > 1 ? ` +${titles.length - 1}` : ''}`;
  return base.slice(0, 80);
}

export async function generateList(userId: string, input: GenerateInput, env: EngineEnv = defaultEnv): Promise<ShoppingListDTO> {
  await assertCapacity(userId);
  const warnings: string[] = [];
  let recipes: Collected['recipes'];
  let servings: Map<string, number>;
  let skippedMeals = 0;
  let missing = 0;
  let budget = input.budget;
  let name = input.name;
  let source: IShoppingList['source'];

  if (input.source === 'meal_plan') {
    const c = await collectForMealPlan(userId, input.mealPlanId);
    ({ recipes, servings, skippedMeals, missing } = c);
    if (budget === undefined && c.plan.budget?.weekly > 0) budget = c.plan.budget.weekly;
    name ??= `Groceries: ${c.plan.name}`.slice(0, 80);
    source = { type: 'meal_plan', mealPlan: oid(input.mealPlanId), recipes: recipes.map((r) => oid(r.id)) };
    if (skippedMeals) warnings.push(`${skippedMeals} custom meal${skippedMeals === 1 ? '' : 's'} without a recipe ${skippedMeals === 1 ? 'was' : 'were'} skipped.`);
  } else {
    const c = await collectForRecipes(input.recipeIds, input.servings);
    ({ recipes, servings, missing } = c);
    name ??= defaultName(recipes.map((r) => r.title));
    source = { type: 'recipes', recipes: recipes.map((r) => oid(r.id)) };
  }
  if (missing > 0) warnings.push(`${missing} recipe${missing === 1 ? '' : 's'} could not be found and ${missing === 1 ? 'was' : 'were'} left out.`);

  const { reqs, unparsed } = collectRecipeRequirements(recipes, servings, env);
  if (unparsed.length) warnings.push(`${unparsed.length} ingredient line${unparsed.length === 1 ? '' : 's'} could not be read - check the quantities.`);
  const ctx: BuildCtx = {
    env,
    pantry: input.applyPantry ? await loadPantryStock(userId, env) : null,
    store: await loadStoreIndex(env),
  };
  const built = buildItems(reqs, ctx);
  warnings.push(...built.warnings);

  const doc = await ShoppingList.create({
    user: userId,
    name,
    source,
    items: built.items.map(dbItem),
    totals: computeTotals(built.items),
    status: 'active',
    budget,
    servings: recipes.map((r) => ({ recipe: oid(r.id), title: r.title, servings: servings.get(r.id) ?? r.servings })),
    generation: { engine: 'v1', at: new Date(), applyPantry: input.applyPantry, warnings, skippedMeals, unparsed: unparsed.slice(0, 30) },
  });
  return dto(doc.toObject() as unknown as Lean);
}

async function ctxFor(userId: string, doc: Lean, env: EngineEnv): Promise<BuildCtx> {
  return {
    env,
    pantry: doc.generation?.applyPantry === false ? null : await loadPantryStock(userId, env),
    store: await loadStoreIndex(env),
  };
}

export async function addRecipesToList(
  userId: string,
  id: string,
  input: { recipeIds: string[]; servings?: Record<string, number> },
  env: EngineEnv = defaultEnv
): Promise<ShoppingListDTO> {
  const first = await loadOwned(userId, id);
  const c = await collectForRecipes(input.recipeIds, input.servings);
  const { reqs } = collectRecipeRequirements(c.recipes, c.servings, env);
  const ctx = await ctxFor(userId, first, env);
  const incoming = aggregate(reqs);

  const res = await mutateItems(userId, id, (doc) => {
    const applied = applyRequirements(doc.items.map(toStoredItem), incoming, ctx);
    const known = new Map((doc.servings ?? []).map((s) => [String(s.recipe), { recipe: s.recipe, title: s.title, servings: s.servings }]));
    for (const r of c.recipes) {
      const prev = known.get(r.id);
      known.set(r.id, { recipe: oid(r.id), title: r.title, servings: (prev?.servings ?? 0) + (c.servings.get(r.id) ?? r.servings) });
    }
    const recipeIds = uniq([...(doc.source?.recipes ?? []).map(String), ...c.recipes.map((r) => r.id)]);
    return {
      items: applied.items,
      set: {
        'source.recipes': recipeIds.map(oid),
        ...(doc.source?.type === 'manual' ? { 'source.type': 'recipes' } : {}),
        servings: [...known.values()],
      },
    };
  });
  return dto(res);
}

// ------------------------------------------------------------------------------------------------
// Items
// ------------------------------------------------------------------------------------------------

export async function addItemToList(
  userId: string,
  id: string,
  body: { text: string } | { name: string; quantity?: number; unit?: string; notes?: string; addedBy: 'user' | 'ai' },
  env: EngineEnv = defaultEnv
): Promise<ShoppingListDTO> {
  const line = 'text' in body ? body.text : [body.quantity, body.unit === 'piece' ? '' : body.unit, body.name].filter((x) => x !== undefined && x !== '').join(' ');
  const req = manualRequirement(line, env);
  if (!req) throw new ApiError(400, 'Type what you want to add');
  const addedBy = 'text' in body ? 'user' : body.addedBy;
  const notes = 'text' in body ? undefined : body.notes;
  const first = await loadOwned(userId, id);
  const ctx = await ctxFor(userId, first, env);
  const res = await mutateItems(userId, id, (doc) => {
    const applied = applyRequirements(doc.items.map(toStoredItem), [req], ctx, addedBy);
    const items = notes
      ? applied.items.map((it) => (it.key === req.key ? { ...it, notes: [it.notes, notes].filter(Boolean).join(' · ').slice(0, 300) } : it))
      : applied.items;
    return { items };
  });
  return dto(res);
}

/** Atomic check-off: positional `$set` plus a version bump so concurrent structural writes retry. */
export async function setChecked(userId: string, id: string, itemId: string, checked: boolean) {
  const res = (await ShoppingList.findOneAndUpdate(
    { _id: id, user: userId, 'items._id': itemId },
    { $set: { 'items.$.checked': checked }, $inc: { __v: 1 } },
    { new: true }
  ).lean()) as unknown as Lean | null;
  if (!res) throw new ApiError(404, 'Item not found');
  const item = res.items.find((i) => String(i._id) === itemId);
  return { item: toItemDTO(item as NonNullable<typeof item>), totals: dto(res).totals };
}

export async function patchItem(
  userId: string,
  id: string,
  itemId: string,
  patch: { checked?: boolean; notes?: string | null; quantity?: number; storeIngredient?: string | null },
  env: EngineEnv = defaultEnv
) {
  const structural = patch.quantity !== undefined || patch.storeIngredient !== undefined;
  if (!structural) {
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ''> = {};
    if (patch.checked !== undefined) $set['items.$.checked'] = patch.checked;
    if (patch.notes !== undefined) {
      if (patch.notes === null) $unset['items.$.notes'] = '';
      else $set['items.$.notes'] = patch.notes;
    }
    const update: Record<string, unknown> = { $inc: { __v: 1 } };
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;
    const res = (await ShoppingList.findOneAndUpdate({ _id: id, user: userId, 'items._id': itemId }, update, { new: true }).lean()) as unknown as Lean | null;
    if (!res) throw new ApiError(404, 'Item not found');
    const item = res.items.find((i) => String(i._id) === itemId);
    return { item: toItemDTO(item as NonNullable<typeof item>), totals: dto(res).totals };
  }

  const first = await loadOwned(userId, id);
  if (!first.items.some((i) => String(i._id) === itemId)) throw new ApiError(404, 'Item not found');
  const ctx: BuildCtx = { env, pantry: null, store: await loadStoreIndex(env) };
  const res = await mutateItems(userId, id, (doc) => {
    const items = doc.items.map(toStoredItem);
    const at = items.findIndex((i) => i._id === itemId);
    if (at === -1) throw new ApiError(404, 'Item not found');
    let next = items[at];
    if (patch.quantity !== undefined) next = repriceItem(next, patch.quantity, ctx);
    if (patch.storeIngredient) {
      const entry = ctx.store?.find((e) => e.doc._id === patch.storeIngredient);
      if (!entry) throw new ApiError(404, 'Store product not found');
      const linked = relinkStore(next, entry, ctx);
      if (!linked) throw new ApiError(400, 'That product cannot be bought in this unit');
      next = linked;
    } else if (patch.storeIngredient === null) {
      const { storeIngredient, storeMatch, ...rest } = next;
      void storeIngredient;
      void storeMatch;
      next = repriceItem({ ...rest, priceSource: 'none' }, next.quantity, { ...ctx, store: null });
    }
    if (patch.checked !== undefined) next = { ...next, checked: patch.checked };
    if (patch.notes !== undefined) next = { ...next, notes: patch.notes ?? undefined };
    items[at] = next;
    return { items };
  });
  const item = res.items.find((i) => String(i._id) === itemId);
  return { item: toItemDTO(item as NonNullable<typeof item>), totals: dto(res).totals };
}

export async function deleteItem(userId: string, id: string, itemId: string) {
  const res = await mutateItems(userId, id, (doc) => {
    const items = doc.items.map(toStoredItem);
    if (!items.some((i) => i._id === itemId)) throw new ApiError(404, 'Item not found');
    return { items: items.filter((i) => i._id !== itemId) };
  });
  return { totals: dto(res).totals };
}

export async function bulkCheck(
  userId: string,
  id: string,
  body: { op: 'check' | 'uncheck'; itemIds?: string[]; aisle?: string; all?: boolean }
): Promise<ShoppingListDTO> {
  const doc = await loadOwned(userId, id);
  const wanted = new Set(body.itemIds ?? []);
  const ids = doc.items
    .filter((i) => !i.inPantry)
    .filter((i) => body.all || (body.aisle !== undefined && i.aisle === body.aisle) || wanted.has(String(i._id)))
    .map((i) => i._id as Types.ObjectId);
  if (!ids.length) return dto(doc);
  const res = (await ShoppingList.findOneAndUpdate(
    { _id: id, user: userId },
    { $set: { 'items.$[el].checked': body.op === 'check' }, $inc: { __v: 1 } },
    { new: true, arrayFilters: [{ 'el._id': { $in: ids } }] }
  ).lean()) as unknown as Lean | null;
  if (!res) throw new ApiError(404, 'Shopping list not found');
  return dto(res);
}

// ------------------------------------------------------------------------------------------------
// Finish trip -> pantry
// ------------------------------------------------------------------------------------------------

/** 23:59:59.999 India time on the IST calendar day of `d` (UTC+5:30), as an instant (inline: no cross-feature import). */
export function endOfDayIST(d: Date): Date {
  const offset = 330 * 60_000;
  const dayStart = Math.floor((d.getTime() + offset) / 86_400_000) * 86_400_000;
  return new Date(dayStart + 86_400_000 - 1 - offset);
}

const FALLBACK_SHELF_DAYS: Record<StorageLocation, number> = { pantry: 60, fridge: 7, freezer: 90 };

export async function completeList(
  userId: string,
  id: string,
  body: { moveToPantry: boolean; actualTotal?: number; itemIds?: string[]; locations?: Record<string, StorageLocation> }
): Promise<{ list: ShoppingListDTO; moved: number; pantryItemIds: string[] }> {
  const now = new Date();
  const picked = body.itemIds ? new Set(body.itemIds) : null;
  const set: Record<string, unknown> = { status: 'completed', completedAt: now };
  if (body.actualTotal !== undefined) set.actualTotal = body.actualTotal;

  let claimed: Lean['items'] = [];
  let claimedOk = false;
  for (let attempt = 0; attempt < RETRIES && !claimedOk; attempt++) {
    const doc = await loadOwned(userId, id);
    const candidates = body.moveToPantry
      ? doc.items.filter((i) => i.checked && !i.inPantry && !i.unquantified && !i.movedToPantry && (!picked || picked.has(String(i._id))))
      : [];
    const update = candidates.length
      ? { $set: { ...set, 'items.$[el].movedToPantry': true, 'items.$[el].purchasedAt': now }, $inc: { __v: 1 } }
      : { $set: set, $inc: { __v: 1 } };
    const old = await ShoppingList.findOneAndUpdate(
      { _id: id, user: userId, ...versionFilter(doc) },
      update,
      candidates.length ? { arrayFilters: [{ 'el._id': { $in: candidates.map((c) => c._id) }, 'el.movedToPantry': { $ne: true } }] } : {}
    ).lean();
    if (old) {
      claimed = candidates;
      claimedOk = true;
    }
  }
  if (!claimedOk) throw new ApiError(409, 'The list was changed by another request. Please try again.');

  const pantryItemIds: string[] = [];
  if (claimed.length) {
    const docs = claimed.map((it) => pantryDoc(userId, it, now, body.locations?.[String(it._id)]));
    try {
      const inserted = await PantryItem.insertMany(docs as unknown as IPantryItem[]);
      inserted.forEach((p) => pantryItemIds.push(String(p._id)));
    } catch (err) {
      // give the claim back so the user can retry
      await ShoppingList.updateOne(
        { _id: id, user: userId },
        { $set: { 'items.$[el].movedToPantry': false }, $unset: { 'items.$[el].purchasedAt': '' }, $inc: { __v: 1 } },
        { arrayFilters: [{ 'el._id': { $in: claimed.map((c) => c._id) } }] }
      );
      throw err;
    }
    await ShoppingList.bulkWrite(
      claimed.map((it, n) => ({
        updateOne: { filter: { _id: oid(id), user: oid(userId), 'items._id': it._id }, update: { $set: { 'items.$.pantryItem': oid(pantryItemIds[n]) }, $inc: { __v: 1 } } },
      }))
    );
  }
  return { list: dto(await loadOwned(userId, id)), moved: claimed.length, pantryItemIds };
}

/** The full PantryItem field set the pantry feature expects (unknown keys are ignored by older schemas). */
function pantryDoc(userId: string, it: Lean['items'][number], purchasedAt: Date, chosen?: StorageLocation) {
  const food = it.foodId ? getFoodById(it.foodId) : null;
  const location: StorageLocation = chosen ?? bestStorageLocation(food);
  const days = getShelfLifeDays(food, location) ?? FALLBACK_SHELF_DAYS[location];
  const unit = (it.unit === 'ml' || it.unit === 'piece' ? it.unit : 'g') as 'g' | 'ml' | 'piece';
  const quantity = it.pack?.bought && it.pack.bought > 0 ? it.pack.bought : it.quantity;
  const unitGrams = unit === 'g' ? 1 : unit === 'ml' ? food?.densityGPerMl || 1 : food?.gramsPerUnit?.piece;
  const expires = new Date(purchasedAt.getTime() + days * 86_400_000);
  return {
    user: oid(userId),
    name: it.name,
    foodId: it.foodId,
    quantity,
    originalQuantity: quantity,
    unit,
    ...(unitGrams ? { unitGrams } : {}),
    category: food?.category ?? 'other',
    location,
    purchasedAt,
    expiresAt: endOfDayIST(expires),
    shelfLifeDays: days,
    expirySource: 'predicted',
    source: 'shopping_list',
    opened: false,
    cooked: false,
    price: it.estimatedCost,
    status: 'active',
    notes: 'From shopping list',
  };
}

// ------------------------------------------------------------------------------------------------
// Store view (cart)
// ------------------------------------------------------------------------------------------------

export async function storeView(userId: string, id: string, env: EngineEnv = defaultEnv): Promise<StoreViewDTO> {
  const doc = await loadOwned(userId, id);
  const index = await loadStoreIndex(env);
  const rows: { item: Lean['items'][number]; cand: NonNullable<ReturnType<typeof matchStoreItem>> }[] = [];
  const buyable = doc.items.filter((i) => !i.inPantry);
  for (const item of buyable) {
    const cand = matchStoreItem({ name: item.name, foodId: item.foodId ?? undefined, unit: item.unit as 'g' | 'ml' | 'piece' }, index, env);
    if (cand) rows.push({ item, cand });
  }
  const ingredients = await loadStoreIngredients(rows.map((r) => r.cand.entry.doc._id));
  const matches: StoreMatchDTO[] = [];
  for (const { item, cand } of rows) {
    const ingredient = ingredients.get(cand.entry.doc._id);
    if (!ingredient) continue;
    const need = item.unquantified ? cand.info.size : item.quantity;
    const cart = cartQuantity(need, cand);
    const note = cart.clamped ? `Only ${ingredient.stock} in stock` : item.unquantified ? 'Staple - check you need it' : undefined;
    matches.push({
      itemId: String(item._id),
      name: item.name,
      confidence: cand.confidence,
      score: cand.score,
      ingredient,
      cartQty: cart.qty,
      cartCost: Math.round(cart.qty * ingredient.pricePerUnit * 100) / 100,
      listCost: storePurchase(need, cand).cost,
      inStock: ingredient.stock >= 1,
      staple: !!item.unquantified,
      note,
    });
  }
  const usable = matches.filter((m) => m.confidence !== 'low' && m.inStock && !m.staple);
  return {
    matches,
    summary: {
      matched: usable.length,
      total: buyable.filter((i) => !i.unquantified).length,
      cartCost: Math.round(usable.reduce((s, m) => s + m.cartCost, 0) * 100) / 100,
      listCost: Math.round(usable.reduce((s, m) => s + m.listCost, 0) * 100) / 100,
    },
  };
}

