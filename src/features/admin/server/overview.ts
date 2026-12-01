import { RECIPE_CATEGORIES } from '@/lib/constants';
import { Recipe } from '@/models/Recipe';
import { User } from '@/models/User';
import type { AdminOverview } from '@/features/admin/types';
import { findRecipeRows } from './recipes';
import { findUserRows } from './users';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * GET /api/admin/overview - everything the dashboard needs in one round trip: parallel counts and aggregates (never a
 * loop over documents). `posts` are recipe comments; `categories` counts the recipe categories that hold >= 1 recipe.
 */
export async function getAdminOverview(): Promise<AdminOverview> {
  const since = new Date(Date.now() - WEEK_MS);

  const [users, admins, blockedUsers, newUsersLast7d, recipes, newRecipesLast7d, byCategory, engagement, recentUsers, recentRecipes] =
    await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ role: 'admin' }),
      User.countDocuments({ blocked: true }),
      User.countDocuments({ createdAt: { $gte: since } }),
      Recipe.countDocuments({}),
      Recipe.countDocuments({ createdAt: { $gte: since } }),
      Recipe.aggregate<{ _id: string; count: number }>([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
      // comments = community posts; both sizes in one pass (`$ifNull`: $size throws on a missing array)
      Recipe.aggregate<{ comments: number; likes: number }>([
        {
          $group: {
            _id: null,
            comments: { $sum: { $size: { $ifNull: ['$comments', []] } } },
            likes: { $sum: { $size: { $ifNull: ['$likes', []] } } },
          },
        },
      ]),
      findUserRows({}, { limit: 5 }),
      findRecipeRows({}, { limit: 5 }),
    ]);

  const counts = new Map(byCategory.map((c) => [c._id, c.count]));
  const recipesByCategory = RECIPE_CATEGORIES.map((category) => ({ category, count: counts.get(category) ?? 0 }));

  return {
    totals: {
      users,
      recipes,
      categories: recipesByCategory.filter((c) => c.count > 0).length,
      posts: engagement[0]?.comments ?? 0,
    },
    recipesByCategory,
    extras: { admins, blockedUsers, newUsersLast7d, newRecipesLast7d, likes: engagement[0]?.likes ?? 0 },
    recentUsers,
    recentRecipes,
  };
}
