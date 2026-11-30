'use client';

import { motion } from 'framer-motion';
import { ChefHat, Clock, Heart } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AiBadge, EmptyState, SmartImage, Spinner } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';
import DietaryCardBadges from '@/features/dietary/components/RecipeCardBadges';
import NutritionCardBadges from '@/features/nutrition/components/RecipeCardBadges';
import { apiFetch } from '@/lib/client/api';
import { totalMinutes } from '@/lib/recipe-utils';
import type { RecipeDTO } from '@/types/recipe';

/** Favorites page: the user's saved recipes. */
export default function FavoritesPage() {
  const { user, ready, toggleFavorite } = useRequireAuth();
  const [recipes, setRecipes] = useState<RecipeDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const favoriteIds = user?.favorites;
  const favoriteKey = (favoriteIds ?? []).join(',');

  useEffect(() => {
    if (!ready) return;
    if (!favoriteKey) {
      setRecipes([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await apiFetch<{ recipes: RecipeDTO[] }>('/recipes', { query: { ids: favoriteKey, limit: 100 } });
        if (!cancelled) setRecipes(data.recipes);
      } catch (err) {
        console.error('Failed to fetch favorites:', err);
        if (!cancelled) setError('Failed to load your favorites. Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, favoriteKey]);

  const handleRemoveFavorite = async (recipeId: string) => {
    try {
      await toggleFavorite(recipeId);
    } catch (err) {
      console.error('Failed to update favorites:', err);
    }
  };

  if (!ready) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="mb-2 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Favorites</h1>
        <p className="text-savora-brown-500">Your saved recipes for easy access</p>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <EmptyState icon={ChefHat} title={error} />
      ) : recipes.length === 0 ? (
        <div className="py-16 text-center">
          <Heart className="mx-auto mb-6 h-20 w-20 text-savora-brown-300" />
          <h2 className="mb-2 text-2xl font-serif font-bold text-savora-brown-800">No favorites yet</h2>
          <p className="mb-8 text-savora-brown-500">Start exploring recipes and save your favorites</p>
          <Link href="/recipes" className="btn-primary">
            Browse Recipes
          </Link>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {recipes.map((recipe) => (
            <motion.div
              key={recipe._id}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="card group overflow-hidden"
            >
              <div className="relative -mx-6 -mt-6 mb-4">
                <Link href={`/recipes/${recipe._id}`}>
                  <SmartImage
                    src={recipe.image?.url}
                    alt={recipe.title}
                    className="h-48 w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </Link>
                <button
                  type="button"
                  onClick={() => handleRemoveFavorite(recipe._id)}
                  className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-red-500 backdrop-blur-sm transition-colors hover:bg-white"
                  aria-label="Remove from favorites"
                >
                  <Heart className="h-5 w-5 fill-current" />
                </button>
                <span className="absolute bottom-3 left-3 rounded-full bg-white/90 px-3 py-1 text-xs font-medium text-savora-green-600 backdrop-blur-sm">
                  {recipe.category}
                </span>
                {recipe.source === 'ai' && <AiBadge className="absolute bottom-3 right-3 !bg-white/90 backdrop-blur-sm" />}
              </div>

              <Link href={`/recipes/${recipe._id}`}>
                <h3 className="mb-2 font-serif font-semibold text-savora-brown-800 transition-colors group-hover:text-savora-green-600">
                  {recipe.title}
                </h3>
              </Link>
              <p className="mb-4 line-clamp-2 text-sm text-savora-brown-500">{recipe.description}</p>

              <div className="mb-3 flex flex-wrap gap-2 empty:hidden">
                <DietaryCardBadges recipe={recipe} />
                <NutritionCardBadges recipe={recipe} />
              </div>

              <div className="flex items-center gap-4 text-sm text-savora-brown-400">
                <div className="flex items-center gap-1">
                  <Clock className="h-4 w-4" />
                  <span>{totalMinutes(recipe)} min</span>
                </div>
                <div className="flex items-center gap-1">
                  <ChefHat className="h-4 w-4" />
                  <span>{recipe.difficulty || 'Medium'}</span>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
