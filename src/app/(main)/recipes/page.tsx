'use client';

import { ChefHat, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import RecipeCard from '@/components/recipes/RecipeCard';
import { EmptyState, Spinner } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import HideUnsafeToggle from '@/features/dietary/components/HideUnsafeToggle';
import { RECIPE_CATEGORIES, RECIPE_DIET_TYPES } from '@/lib/constants';
import { apiFetch } from '@/lib/client/api';
import { hasLiked } from '@/lib/recipe-utils';
import type { Pagination } from '@/types/api';
import type { RecipeDTO } from '@/types/recipe';

const PAGE_SIZE = 12;

interface RecipesResponse {
  recipes: RecipeDTO[];
  pagination: Pagination;
}

/** Recipes page: all recipes with search and filters. */
export default function RecipesPage() {
  const router = useRouter();
  const { user, isAuthenticated } = useAuth();

  const [recipes, setRecipes] = useState<RecipeDTO[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [dietType, setDietType] = useState('');
  /** "Hide recipes unsafe for me" (dietary profile), sent as `safeFor=me` */
  const [hideUnsafe, setHideUnsafe] = useState(false);
  const requestId = useRef(0);

  const fetchRecipes = useCallback(
    async (opts: { page?: number; search?: string } = {}) => {
      const page = opts.page ?? 1;
      const id = ++requestId.current;
      try {
        if (page === 1) {
          setLoading(true);
          setError(null);
        } else {
          setLoadingMore(true);
        }
        const data = await apiFetch<RecipesResponse>('/recipes', {
          query: {
            category,
            dietType,
            search: opts.search ?? search,
            page,
            limit: PAGE_SIZE,
            safeFor: hideUnsafe ? 'me' : undefined, // the API ignores it for guests
          },
        });
        if (id !== requestId.current) return; // a newer request superseded this one
        setRecipes((prev) => (page === 1 ? data.recipes || [] : [...prev, ...(data.recipes || [])]));
        setPagination(data.pagination);
      } catch (err) {
        if (id !== requestId.current) return;
        console.error('Failed to load recipes:', err);
        setError('Failed to load recipes. Please try again.');
        if (page === 1) setRecipes([]);
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    // `search` is intentionally read at call time (searching happens on submit, not on every keystroke)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [category, dietType, hideUnsafe]
  );

  // Re-fetch whenever a filter select changes.
  useEffect(() => {
    fetchRecipes({ page: 1 });
  }, [fetchRecipes]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    fetchRecipes({ page: 1, search });
  };

  const handleLike = async (recipeId: string) => {
    if (!user) return;
    // Optimistic update
    setRecipes((prev) =>
      prev.map((r) => {
        if (r._id !== recipeId) return r;
        const liked = hasLiked(r, user._id);
        const likes = liked ? r.likes.filter((l) => String(l) !== user._id) : [...(r.likes || []), user._id];
        return { ...r, likes };
      })
    );
    try {
      await apiFetch(`/recipes/${recipeId}/like`, { method: 'POST' });
    } catch (err) {
      console.error('Failed to like recipe:', err);
      fetchRecipes({ page: 1 }); // roll back to server state
    }
  };

  const handleClearFilters = () => {
    setCategory('');
    setDietType('');
    setSearch('');
    setHideUnsafe(false);
    if (!category && !dietType && !hideUnsafe) fetchRecipes({ page: 1, search: '' });
  };

  const hasFilters = Boolean(category || dietType || search || hideUnsafe);
  const canLoadMore = pagination ? pagination.page < pagination.pages : false;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="mb-2 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Recipes</h1>
          <p className="text-savora-brown-500">Discover delicious recipes for every occasion</p>
        </div>

        {isAuthenticated && (
          <Link href="/recipes/create" className="btn-primary inline-flex items-center gap-2 self-start">
            <Plus className="h-4 w-4" />
            Add Recipe
          </Link>
        )}
      </div>

      {/* Search and Filters */}
      <div className="card mb-8">
        <form onSubmit={handleSearch} className="flex flex-col gap-4 sm:flex-row" role="search">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipes..."
              aria-label="Search recipes"
              maxLength={100}
              className="input pl-12"
            />
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Category"
            className="input sm:w-40"
          >
            <option value="">All Categories</option>
            {RECIPE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={dietType}
            onChange={(e) => setDietType(e.target.value)}
            aria-label="Diet type"
            className="input sm:w-40"
          >
            <option value="">All Diets</option>
            {RECIPE_DIET_TYPES.map((diet) => (
              <option key={diet} value={diet}>
                {diet}
              </option>
            ))}
          </select>

          {/* renders nothing for guests and for profiles without any diet / allergen / dislike */}
          <HideUnsafeToggle value={hideUnsafe} onChange={setHideUnsafe} />

          <button type="submit" className="btn-primary">
            Search
          </button>
        </form>

        {hasFilters && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-savora-beige-200 pt-4">
            <span className="text-sm text-savora-brown-500">Active filters:</span>
            {category && (
              <span className="rounded-full bg-savora-green-50 px-2 py-1 text-xs text-savora-green-600">{category}</span>
            )}
            {dietType && (
              <span className="rounded-full bg-savora-beige-100 px-2 py-1 text-xs text-savora-brown-600">{dietType}</span>
            )}
            {hideUnsafe && (
              <span className="rounded-full bg-savora-green-50 px-2 py-1 text-xs text-savora-green-600">Safe for me</span>
            )}
            {search && (
              <span className="rounded-full bg-savora-brown-100 px-2 py-1 text-xs text-savora-brown-600">
                &quot;{search}&quot;
              </span>
            )}
            <button
              type="button"
              onClick={handleClearFilters}
              className="ml-2 text-xs text-savora-brown-400 underline hover:text-savora-brown-600"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Recipes list */}
      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <EmptyState
          icon={ChefHat}
          title={error}
          action={
            <button type="button" onClick={() => fetchRecipes({ page: 1 })} className="btn-primary mt-4">
              Try Again
            </button>
          }
        />
      ) : recipes.length === 0 ? (
        <EmptyState
          icon={ChefHat}
          title="No recipes found"
          description={hasFilters ? 'Try adjusting your search or filters' : 'Be the first to add a recipe!'}
          action={
            isAuthenticated ? (
              <Link href="/recipes/create" className="btn-primary">
                Add Your First Recipe
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="space-y-6">
            {recipes.map((recipe) => (
              <RecipeCard
                key={recipe._id}
                recipe={recipe}
                liked={hasLiked(recipe, user?._id)}
                isAuthenticated={isAuthenticated}
                onLike={handleLike}
                onRequireLogin={() => router.push('/login?next=/recipes')}
              />
            ))}
          </div>
          {canLoadMore && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => fetchRecipes({ page: (pagination?.page ?? 1) + 1 })}
                disabled={loadingMore}
                className="btn-secondary disabled:opacity-50"
              >
                {loadingMore ? 'Loading...' : 'Load more recipes'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
