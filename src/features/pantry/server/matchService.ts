/** Use-It-Up and single-recipe pantry matching (DB loading around the pure matcher). Server only. */
import { Types } from 'mongoose';
import { ApiError } from '@/lib/api';
import { Recipe, type IRecipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { PantryItem, type IPantryItem } from '@/models/PantryItem';
import { buildPantryIndex, matchRecipe, rankRecipes, type MatchItem, type MatchProfile, type MatchRecipe } from '../lib/matcher';
import type { PantryMatchDTO, RecipeMatch, UseItUpResult } from '../types';

const RECIPE_SCAN_LIMIT = 400;
const RECIPE_FIELDS = 'title image category servings prepTime cookTime ingredients allergens dietTags';

type LeanItem = IPantryItem;
type LeanRecipe = Pick<IRecipe, '_id' | 'title' | 'image' | 'category' | 'servings' | 'prepTime' | 'cookTime' | 'ingredients' | 'allergens' | 'dietTags'>;

export function toMatchItem(d: LeanItem): MatchItem {
  return {
    id: String(d._id),
    name: d.name,
    foodId: d.foodId,
    category: d.category,
    quantity: d.quantity,
    originalQuantity: d.originalQuantity,
    unit: d.unit,
    unitGrams: d.unitGrams,
    price: d.price,
    expiresAt: new Date(d.expiresAt),
  };
}

export function toMatchRecipe(r: LeanRecipe): MatchRecipe {
  return {
    id: String(r._id),
    title: r.title,
    image: r.image?.url,
    category: r.category,
    servings: r.servings || 1,
    prepTime: r.prepTime || 0,
    cookTime: r.cookTime || 0,
    ingredients: (r.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity, foodId: i.foodId, grams: i.grams })),
    allergens: (r.allergens ?? []) as string[],
    dietTags: (r.dietTags ?? []) as string[],
  };
}

export async function loadActiveItems(userId: string): Promise<LeanItem[]> {
  return PantryItem.find({ user: new Types.ObjectId(userId), status: 'active' }).lean<LeanItem[]>();
}

/** Recent recipes that share a food with the pantry (uses the `ingredients.foodId` index), plus un-enriched recipes. Bounded. */
export async function loadCandidateRecipes(items: LeanItem[]): Promise<LeanRecipe[]> {
  const foodIds = [...new Set(items.map((i) => i.foodId).filter((f): f is string => !!f))];
  const filter = foodIds.length
    ? { $or: [{ 'ingredients.foodId': { $in: foodIds } }, { 'ingredients.foodId': { $exists: false } }] }
    : {};
  return Recipe.find(filter).select(RECIPE_FIELDS).sort({ createdAt: -1 }).limit(RECIPE_SCAN_LIMIT).lean<LeanRecipe[]>();
}

export async function loadProfile(userId: string): Promise<MatchProfile | null> {
  const u = await User.findById(userId)
    .select('profile')
    .lean<{ profile?: { allergens?: string[]; dietType?: string; dislikedIngredients?: string[]; intolerances?: string[] } }>();
  if (!u?.profile) return null;
  return {
    allergens: u.profile.allergens ?? [],
    dietType: u.profile.dietType ?? 'none',
    dislikedIngredients: u.profile.dislikedIngredients ?? [],
    intolerances: u.profile.intolerances ?? [],
  };
}

export async function useItUp(
  userId: string,
  opts: { limit: number; maxMissing: number; assumeStaples: boolean; respectProfile: boolean },
  now: Date = new Date()
): Promise<UseItUpResult> {
  const items = await loadActiveItems(userId);
  if (items.length === 0) {
    return { recipes: [], basket: [], meta: { mode: 'coverage', scanned: 0, engine: 'rules', pantryCount: 0 } };
  }
  const [recipes, profile] = await Promise.all([loadCandidateRecipes(items), opts.respectProfile ? loadProfile(userId) : Promise.resolve(null)]);
  const ranked = rankRecipes(items.map(toMatchItem), recipes.map(toMatchRecipe), { ...opts, profile }, now);
  return {
    recipes: ranked.recipes,
    basket: ranked.basket,
    meta: { mode: ranked.mode, scanned: ranked.scanned, engine: 'rules', pantryCount: items.length },
  };
}

/** The slot's view: how well does this one recipe fit the pantry (never filtered out). */
export async function matchOne(userId: string, recipeId: string, now: Date = new Date()): Promise<PantryMatchDTO> {
  const recipe = await Recipe.findById(recipeId).select(RECIPE_FIELDS).lean<LeanRecipe>();
  if (!recipe) throw new ApiError(404, 'Recipe not found');
  const items = await loadActiveItems(userId);
  const idx = buildPantryIndex(items.map(toMatchItem), now);
  const scored = matchRecipe(toMatchRecipe(recipe), idx, { maxMissing: 99, assumeStaples: true, respectProfile: false }, 1, true);
  const match: RecipeMatch =
    scored?.match ?? {
      recipeId,
      title: recipe.title,
      image: recipe.image?.url,
      category: recipe.category,
      cookTimeMin: (recipe.prepTime || 0) + (recipe.cookTime || 0),
      servings: recipe.servings || 1,
      score: 0,
      scoreParts: { rescue: 0, coverage: 0, sparse: 0, quick: 0 },
      coveragePct: 0,
      haveCount: 0,
      totalCount: 0,
      stapleCount: 0,
      matched: [],
      missing: [],
      rescuedItems: [],
      reasons: [],
    };
  return { ...match, pantryCount: items.length };
}
