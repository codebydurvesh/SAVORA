/**
 * MongoDB -> plain data for the pure recommender, plus the in-process model cache.
 *
 *  - The GLOBAL model (TF-IDF, CF matrix, popularity) is built from <= 1000 recipes and <= 20k events and cached
 *    per serverless instance for 45 s (`invalidateModel()` is called when a recipe is created).
 *  - USER signals (own events, favourites, likes, profile, pantry) are read fresh on every request, so a dismiss or a
 *    like affects the very next call.
 */
import type { Types } from 'mongoose';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import { PantryItem } from '@/models/PantryItem';
import type { RecipeLite } from '../lib/features';
import { buildModel, type RecModel, type UserSignals } from '../lib/recommender';
import { PSEUDO_AGE_DAYS, DAY_MS, type InteractionEvent } from '../lib/signals';
import type { PantryEntry } from '../lib/pantryMatch';

/** 45 s per instance (0 under test); `RECS_MODEL_TTL_MS` overrides it (tests exercise the stale-cache path with it). */
const modelTtlMs = (): number => Number(process.env.RECS_MODEL_TTL_MS ?? (process.env.NODE_ENV === 'test' ? 0 : 45_000));
const MAX_RECIPES = 1000;
const MAX_EVENTS = 20_000;
const MAX_FAVORITE_USERS = 2000;
const EVENT_WINDOW_DAYS = 90;

export interface LeanRecipe {
  _id: Types.ObjectId;
  title: string;
  description?: string;
  image?: { url?: string };
  ingredients?: { name: string; foodId?: string }[];
  category?: string;
  dietType?: string;
  cuisine?: string;
  tags?: string[];
  source?: string;
  prepTime?: number;
  cookTime?: number;
  servings?: number;
  difficulty?: string;
  author?: Types.ObjectId;
  variantOf?: Types.ObjectId;
  createdAt?: Date;
  likes?: Types.ObjectId[];
  allergens?: string[];
  dietTags?: string[];
  nutrition?: { perServing?: { calories?: number; protein?: number } };
}

const RECIPE_SELECT =
  'title description image.url ingredients.name ingredients.foodId category dietType cuisine tags source prepTime cookTime servings difficulty author variantOf createdAt likes allergens dietTags nutrition.perServing.calories nutrition.perServing.protein';

export function toLite(d: LeanRecipe): RecipeLite {
  return {
    id: String(d._id),
    title: d.title,
    description: d.description ?? '',
    imageUrl: d.image?.url ?? '',
    category: d.category ?? 'Lunch',
    dietType: d.dietType ?? 'Balanced',
    cuisine: d.cuisine,
    tags: d.tags ?? [],
    prepTime: d.prepTime ?? 0,
    cookTime: d.cookTime ?? 0,
    servings: d.servings ?? 1,
    difficulty: d.difficulty ?? 'Medium',
    source: d.source ?? 'user',
    ingredients: (d.ingredients ?? []).map((i) => ({ name: i.name, foodId: i.foodId })),
    authorId: d.author ? String(d.author) : '',
    variantOf: d.variantOf ? String(d.variantOf) : undefined,
    createdAt: d.createdAt ? new Date(d.createdAt).getTime() : 0,
    likes: (d.likes ?? []).map(String),
    allergens: d.allergens,
    dietTags: d.dietTags,
    calories: d.nutrition?.perServing?.calories,
    protein: d.nutrition?.perServing?.protein,
  };
}

let cached: { model: RecModel; at: number } | null = null;
let inflight: Promise<RecModel> | null = null;

export function invalidateModel(): void {
  cached = null;
}

async function buildFromDb(now: number): Promise<RecModel> {
  const docs = await Recipe.find({})
    .select(RECIPE_SELECT)
    .sort({ createdAt: -1 })
    .limit(MAX_RECIPES)
    .lean<LeanRecipe[]>();
  const recipes = docs.map(toLite);
  const known = new Set(recipes.map((r) => r.id));

  const since = new Date(now - EVENT_WINDOW_DAYS * DAY_MS);
  const rows = await RecipeInteraction.find({ createdAt: { $gte: since } })
    .select('user recipe type createdAt')
    .sort({ createdAt: -1 })
    .limit(MAX_EVENTS)
    .lean();
  const events: InteractionEvent[] = [];
  const have = new Set<string>();
  for (const row of rows) {
    const recipe = String(row.recipe);
    if (!known.has(recipe)) continue;
    const user = String(row.user);
    events.push({ user, recipe, type: row.type, at: new Date(row.createdAt).getTime() });
    have.add(`${user}|${recipe}|${row.type}`);
  }

  // Explicit signals without timestamps: Recipe.likes -> 'like', User.favorites -> 'save' (only if not already logged)
  const pseudoAt = now - PSEUDO_AGE_DAYS * DAY_MS;
  for (const r of recipes) {
    for (const user of r.likes) {
      if (!have.has(`${user}|${r.id}|like`)) events.push({ user, recipe: r.id, type: 'like', at: pseudoAt, pseudo: true });
    }
  }
  const favUsers = await User.find({ 'favorites.0': { $exists: true } })
    .select('favorites')
    .limit(MAX_FAVORITE_USERS)
    .lean();
  for (const u of favUsers) {
    for (const f of u.favorites ?? []) {
      const recipe = String(f);
      if (known.has(recipe) && !have.has(`${u._id}|${recipe}|save`)) {
        events.push({ user: String(u._id), recipe, type: 'save', at: pseudoAt, pseudo: true });
      }
    }
  }
  return buildModel({ recipes, events, now });
}

/** The cached global model (rebuilt at most every 45 s per instance; concurrent callers share one build). */
export async function getModel(now = Date.now()): Promise<RecModel> {
  if (cached && now - cached.at < modelTtlMs()) return cached.model;
  if (!inflight) {
    inflight = buildFromDb(now)
      .then((model) => {
        cached = { model, at: now };
        return model;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/** Fresh per-request signals of one user. A failing pantry query degrades to an empty pantry. */
export async function loadUserSignals(userId: string, now = Date.now()): Promise<UserSignals> {
  const [user, rows, liked] = await Promise.all([
    User.findById(userId).select('favorites profile').lean(),
    RecipeInteraction.find({ user: userId }).select('recipe type createdAt').sort({ createdAt: -1 }).limit(500).lean(),
    Recipe.find({ likes: userId }).select('_id').lean(),
  ]);

  const events: InteractionEvent[] = rows.map((r) => ({
    user: userId,
    recipe: String(r.recipe),
    type: r.type,
    at: new Date(r.createdAt).getTime(),
  }));
  const has = new Set(events.map((e) => `${e.recipe}|${e.type}`));
  const pseudoAt = now - PSEUDO_AGE_DAYS * DAY_MS;
  for (const l of liked) {
    const recipe = String(l._id);
    if (!has.has(`${recipe}|like`)) events.push({ user: userId, recipe, type: 'like', at: pseudoAt, pseudo: true });
  }
  for (const f of user?.favorites ?? []) {
    const recipe = String(f);
    if (!has.has(`${recipe}|save`)) events.push({ user: userId, recipe, type: 'save', at: pseudoAt, pseudo: true });
  }

  let pantry: PantryEntry[] = [];
  try {
    const items = await PantryItem.find({ user: userId, status: 'active' }).select('name foodId expiresAt').lean();
    pantry = items.map((i) => ({
      name: i.name,
      foodId: i.foodId || undefined,
      expiresAt: i.expiresAt ? new Date(i.expiresAt).getTime() : null,
    }));
  } catch {
    pantry = [];
  }

  return { id: userId, events, profile: user?.profile ?? null, pantry };
}
