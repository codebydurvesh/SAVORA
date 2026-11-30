import type { Types } from 'mongoose';
import { escapeRegex } from '@/lib/api';
import { Ingredient } from '@/models/Ingredient';
import { MealPlan } from '@/models/MealPlan';
import { PantryItem } from '@/models/PantryItem';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import type { RecipeInput } from '../lib/aggregate';
import { buildPantryStock, type PantryRow, type PantryStock } from '../lib/pantry';
import { buildStoreIndex, type StoreEntry } from '../lib/storeMatch';
import type { EngineEnv, StoreIngredientLite } from '../lib/types';
import type { RecipeLite, StoreIngredientDTO } from '../types';

/** Recipes (public content) by id, in the shape the engine wants. */
export async function loadRecipes(ids: string[]): Promise<RecipeInput[]> {
  if (!ids.length) return [];
  const docs = await Recipe.find({ _id: { $in: ids } })
    .select('title servings ingredients')
    .lean();
  return docs.map((r) => ({
    id: String(r._id),
    title: r.title,
    servings: r.servings > 0 ? r.servings : 1,
    ingredients: (r.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity, foodId: i.foodId ?? undefined })),
  }));
}

/** Recipes with their instructions (for "Did you forget?" cooking-method rules). */
export async function loadRecipeTexts(ids: string[]): Promise<{ titles: string[]; steps: string }> {
  if (!ids.length) return { titles: [], steps: '' };
  const docs = await Recipe.find({ _id: { $in: ids } })
    .select('title steps')
    .limit(12)
    .lean();
  return { titles: docs.map((d) => d.title), steps: docs.flatMap((d) => (d.steps ?? []).map((st) => st.instruction)).join(' ') };
}

export async function loadPantryRows(userId: string): Promise<PantryRow[]> {
  const rows = await PantryItem.find({ user: userId, status: 'active' }).lean();
  return rows.map((r) => {
    const x = r as typeof r & { unitGrams?: number };
    return {
      _id: String(r._id),
      name: r.name,
      foodId: r.foodId ?? undefined,
      quantity: r.quantity,
      unit: r.unit,
      unitGrams: typeof x.unitGrams === 'number' ? x.unitGrams : undefined,
      expiresAt: r.expiresAt,
      status: r.status,
    };
  });
}

export async function loadPantryStock(userId: string, env: EngineEnv, now = new Date()): Promise<PantryStock> {
  return buildPantryStock(await loadPantryRows(userId), env, now);
}

let storeMemo: { at: number; docs: StoreIngredientLite[] } | null = null;
const STORE_TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 60_000;

/** The store catalogue (small), memoised for a minute per server instance. */
export async function loadStoreCatalogue(): Promise<StoreIngredientLite[]> {
  if (storeMemo && Date.now() - storeMemo.at < STORE_TTL_MS) return storeMemo.docs;
  const docs = await Ingredient.find().select('name category unit pricePerUnit stock').lean();
  const lite = docs.map((d) => ({ _id: String(d._id), name: d.name, category: d.category, unit: d.unit, pricePerUnit: d.pricePerUnit, stock: d.stock }));
  storeMemo = { at: Date.now(), docs: lite };
  return lite;
}

export async function loadStoreIndex(env: EngineEnv): Promise<StoreEntry[]> {
  return buildStoreIndex(await loadStoreCatalogue(), env);
}

export async function loadStoreIngredients(ids: string[]): Promise<Map<string, StoreIngredientDTO>> {
  if (!ids.length) return new Map();
  const docs = await Ingredient.find({ _id: { $in: ids } }).lean();
  return new Map(
    docs.map((d) => [
      String(d._id),
      {
        _id: String(d._id),
        name: d.name,
        image: { url: d.image?.url ?? '', publicId: d.image?.publicId },
        category: d.category,
        unit: d.unit,
        pricePerUnit: d.pricePerUnit,
        stock: d.stock,
        description: d.description,
      },
    ])
  );
}

export async function loadProfile(userId: string) {
  const u = await User.findById(userId).select('profile favorites').lean();
  return { profile: u?.profile, favorites: (u?.favorites ?? []).map(String) };
}

const toLite = (r: { _id: Types.ObjectId; title: string; servings: number; image?: { url?: string } }): RecipeLite => ({
  _id: String(r._id),
  title: r.title,
  servings: r.servings > 0 ? r.servings : 1,
  image: r.image?.url,
});

/** Data for the Generate modal: the user's meal plans, favourites and a recipe search. Reads models directly. */
export async function loadSources(userId: string, q?: string) {
  const [plans, { favorites }] = await Promise.all([
    MealPlan.find({ user: userId, status: { $ne: 'archived' } })
      .sort({ weekStart: -1 })
      .limit(10)
      .select('name weekStart budget days')
      .lean(),
    loadProfile(userId),
  ]);
  const favDocs = favorites.length
    ? await Recipe.find({ _id: { $in: favorites.slice(0, 12) } }).select('title servings image').lean()
    : [];
  const found = q
    ? await Recipe.find({ title: { $regex: escapeRegex(q), $options: 'i' } })
        .select('title servings image')
        .limit(12)
        .lean()
    : await Recipe.find().sort({ createdAt: -1 }).select('title servings image').limit(12).lean();
  return {
    mealPlans: plans.map((p) => ({
      _id: String(p._id),
      name: p.name,
      weekStart: new Date(p.weekStart).toISOString(),
      mealCount: (p.days ?? []).reduce((n, d) => n + (d.meals ?? []).filter((m) => m.recipe).length, 0),
      budget: p.budget?.weekly || undefined,
    })),
    favorites: favDocs.map(toLite),
    recipes: found.map(toLite),
  };
}
