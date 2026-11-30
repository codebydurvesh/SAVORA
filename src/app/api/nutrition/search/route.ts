import { apiHandler, escapeRegex, parseQuery } from '@/lib/api';
import { searchFoods } from '@/lib/food';
import { searchQuery } from '@/features/nutrition/lib/schemas';
import type { FoodHit, RecipeHit } from '@/features/nutrition/types';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

/** GET /api/nutrition/search?q= - foods (knowledge base) + recipes (title) for the log's "add food" dialog. Public. */
export const GET = apiHandler(
  async (req) => {
    const { q } = parseQuery(req, searchQuery);

    const foods: FoodHit[] = searchFoods(q, 8).map((f) => ({
      id: f.id,
      name: f.name,
      category: f.category,
      per100g: f.per100g,
      pieceGrams: f.gramsPerUnit?.piece,
    }));

    const docs = await Recipe.find({ title: { $regex: escapeRegex(q), $options: 'i' } })
      .select('title servings category image nutrition')
      .sort({ title: 1 })
      .limit(8)
      .lean();
    const recipes: RecipeHit[] = docs.map((r) => ({
      _id: String(r._id),
      title: r.title,
      servings: r.servings || 1,
      category: r.category,
      image: r.image ? { url: r.image.url } : undefined,
      caloriesPerServing: r.nutrition?.perServing?.calories !== undefined ? Math.round(r.nutrition.perServing.calories) : undefined,
    }));

    return { foods, recipes };
  },
  { rateLimit: { key: 'nutrition:search', limit: 120, windowSec: 60 } }
);
