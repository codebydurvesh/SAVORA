'use client';

import { motion } from 'framer-motion';
import { ArrowLeft, BookmarkPlus, Check, ChefHat, Clock, Heart, Share2, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AiBadge, LazyMount, SmartImage, Spinner } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError, apiFetch } from '@/lib/client/api';
import { commenterName, hasLiked, totalMinutes, authorName } from '@/lib/recipe-utils';
import type { RecipeDTO } from '@/types/recipe';

// Feature slots (stubs until each feature agent fills them in)
import IngredientRowSlot from '@/features/substitutions/components/IngredientRowSlot';
import DietarySlot from '@/features/dietary/components/RecipeDetailSlot';
import NutritionSlot from '@/features/nutrition/components/RecipeDetailSlot';
import SubstitutionsSlot from '@/features/substitutions/components/RecipeDetailSlot';
import CookingAssistantSlot from '@/features/cooking-assistant/components/RecipeDetailSlot';
import MealPlannerSlot from '@/features/meal-planner/components/RecipeDetailSlot';
import ShoppingListSlot from '@/features/shopping-list/components/RecipeDetailSlot';
import PantrySlot from '@/features/pantry/components/RecipeDetailSlot';
import RecommendationsSlot from '@/features/recommendations/components/RecipeDetailSlot';

/** Recipe detail page: full recipe with ingredients, steps, smart tools and comments. */
export default function RecipeDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { isAuthenticated, user, toggleFavorite, isFavorite } = useAuth();

  const [recipe, setRecipe] = useState<RecipeDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchRecipe = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      try {
        if (!opts.silent) setLoading(true);
        setError(null);
        const data = await apiFetch<{ recipe: RecipeDTO }>(`/recipes/${id}`);
        setRecipe(data.recipe);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Recipe not found');
        console.error(err);
      } finally {
        setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    fetchRecipe();
  }, [fetchRecipe]);

  const liked = recipe ? hasLiked(recipe, user?._id) : false;

  const goLogin = () => router.push(`/login?next=${encodeURIComponent(`/recipes/${id}`)}`);

  const handleLike = async () => {
    if (!isAuthenticated) return goLogin();
    try {
      await apiFetch(`/recipes/${id}/like`, { method: 'POST' });
      fetchRecipe({ silent: true });
    } catch (err) {
      console.error('Failed to like recipe:', err);
    }
  };

  const handleComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) return goLogin();
    setCommentError(null);
    setPosting(true);
    try {
      await apiFetch(`/recipes/${id}/comment`, { method: 'POST', body: { text: comment } });
      setComment('');
      fetchRecipe({ silent: true });
    } catch (err) {
      setCommentError(err instanceof ApiClientError ? err.message : 'Failed to post comment');
    } finally {
      setPosting(false);
    }
  };

  const handleFavorite = async () => {
    if (!isAuthenticated) return goLogin();
    try {
      await toggleFavorite(id);
    } catch (err) {
      console.error('Failed to update favorites:', err);
    }
  };

  const handleShare = async () => {
    const url = `${window.location.origin}/recipes/${id}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: recipe?.title || 'SAVORA Recipe',
          text: recipe?.description || 'Check out this recipe!',
          url,
        });
      } catch {
        // user cancelled
      }
    } else {
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch (err) {
        console.error('Failed to copy:', err);
        // clipboard blocked (permissions / insecure context): let the person copy the link by hand instead of failing silently
        window.prompt('Copy this link', url);
      }
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !recipe) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <div className="text-center">
          <h1 className="mb-2 text-2xl font-serif font-bold text-savora-brown-800">Recipe not found</h1>
          <p className="mb-4 text-savora-brown-500">We could not open that recipe. It may have been removed, or the link is incomplete.</p>
          <Link href="/recipes" className="link">
            Back to recipes
          </Link>
        </div>
      </div>
    );
  }

  const author = authorName(recipe);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Link
        href="/recipes"
        className="mb-6 inline-flex items-center gap-2 text-savora-brown-500 transition-colors hover:text-savora-green-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to recipes
      </Link>

      <motion.article initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        {/* Hero image */}
        <div className="relative mb-8 overflow-hidden rounded-2xl">
          <SmartImage src={recipe.image?.url} alt={recipe.title} className="h-64 w-full object-cover sm:h-96" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />

          <div className="absolute left-4 top-4 flex flex-wrap gap-2">
            <span className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-savora-green-600 backdrop-blur-sm">
              {recipe.category}
            </span>
            {recipe.dietType && (
              <span className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-savora-brown-600 backdrop-blur-sm">
                {recipe.dietType}
              </span>
            )}
            {recipe.source === 'ai' && <AiBadge className="!bg-white/90 !py-2 !text-sm backdrop-blur-sm" />}
          </div>
        </div>

        {/* Header */}
        <div className="mb-8">
          <h1 className="mb-4 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">{recipe.title}</h1>

          <p className="mb-4 text-lg leading-relaxed text-savora-brown-500">{recipe.description}</p>

          {author && (
            <p className="mb-6 text-savora-brown-500">
              Recipe by <span className="font-semibold text-savora-green-600">{author}</span>
            </p>
          )}

          <div className="mb-6 flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2 text-savora-brown-500">
              <Clock className="h-5 w-5" />
              <span>{totalMinutes(recipe)} min</span>
            </div>
            <div className="flex items-center gap-2 text-savora-brown-500">
              <Users className="h-5 w-5" />
              <span>{recipe.servings || 2} servings</span>
            </div>
            <div className="flex items-center gap-2 text-savora-brown-500">
              <ChefHat className="h-5 w-5" />
              <span>{recipe.difficulty || 'Medium'}</span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-4 border-b border-savora-beige-200 pb-6">
            <button
              type="button"
              onClick={handleLike}
              aria-pressed={liked}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 transition-colors ${
                liked
                  ? 'bg-red-50 text-red-500'
                  : 'bg-savora-beige-100 text-savora-brown-500 hover:bg-savora-beige-200'
              }`}
            >
              <Heart className={`h-5 w-5 ${liked ? 'fill-current' : ''}`} />
              <span>{recipe.likes?.length || 0}</span>
            </button>

            <button
              type="button"
              onClick={handleFavorite}
              aria-pressed={isFavorite(id)}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 transition-colors ${
                isFavorite(id)
                  ? 'bg-savora-green-50 text-savora-green-600'
                  : 'bg-savora-beige-100 text-savora-brown-500 hover:bg-savora-beige-200'
              }`}
            >
              <BookmarkPlus className="h-5 w-5" />
              <span>{isFavorite(id) ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={handleShare}
              className="flex items-center gap-2 rounded-xl bg-savora-beige-100 px-4 py-2 text-savora-brown-500 transition-colors hover:bg-savora-beige-200"
            >
              {copied ? (
                <>
                  <Check className="h-5 w-5 text-green-500" />
                  <span className="text-green-500">Copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="h-5 w-5" />
                  <span>Share</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Content grid */}
        <div className="mb-12 grid gap-8 md:grid-cols-3">
          {/* Ingredients */}
          <div className="md:col-span-1">
            <div className="card sticky top-24">
              <h2 className="mb-4 text-xl font-serif font-semibold text-savora-brown-800">Ingredients</h2>
              <ul className="space-y-3">
                {recipe.ingredients?.map((ingredient, index) => (
                  <li key={ingredient._id ?? index} className="flex items-start gap-3 text-savora-brown-600">
                    <span className="mt-2 h-2 w-2 flex-shrink-0 rounded-full bg-savora-green-500" />
                    <span className="flex-1">
                      <strong className="font-medium">{ingredient.quantity}</strong> {ingredient.name}
                    </span>
                    <IngredientRowSlot recipe={recipe} ingredient={ingredient} index={index} />
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Instructions */}
          <div className="md:col-span-2">
            <h2 className="mb-6 text-xl font-serif font-semibold text-savora-brown-800">Instructions</h2>
            <ol className="space-y-6">
              {recipe.steps?.map((step) => (
                <li key={step._id ?? step.stepNumber} className="flex gap-4">
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-savora-green-500 text-sm font-semibold text-white">
                    {step.stepNumber}
                  </span>
                  <p className="pt-1 leading-relaxed text-savora-brown-600">{step.instruction}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Smart tools - each feature renders its own card (nothing is shown until at least one is enabled).
            Lazy-mounted: the slots fetch on mount, so they only start when the section is about to scroll into view. */}
        <LazyMount placeholderHeight={160}>
          <section
            aria-labelledby="smart-tools-heading"
            className="mb-12 border-t border-savora-beige-200 pt-8 [&:has(.smart-tools-grid:empty)]:hidden"
          >
            <h2
              id="smart-tools-heading"
              className="mb-6 flex items-center gap-2 text-xl font-serif font-semibold text-savora-brown-800"
            >
              <Sparkles className="h-5 w-5 text-savora-green-600" aria-hidden />
              Smart tools
            </h2>
            <div className="smart-tools-grid space-y-6">
              <DietarySlot recipe={recipe} />
              <NutritionSlot recipe={recipe} />
              <SubstitutionsSlot recipe={recipe} />
              <CookingAssistantSlot recipe={recipe} />
              <MealPlannerSlot recipe={recipe} />
              <ShoppingListSlot recipe={recipe} />
              <PantrySlot recipe={recipe} />
              <RecommendationsSlot recipe={recipe} />
            </div>
          </section>
        </LazyMount>

        {/* Comments */}
        <div className="border-t border-savora-beige-200 pt-8">
          <h2 className="mb-6 text-xl font-serif font-semibold text-savora-brown-800">
            Comments ({recipe.comments?.length || 0})
          </h2>

          <form onSubmit={handleComment} className="mb-8">
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={isAuthenticated ? 'Share your thoughts...' : 'Login to comment'}
              aria-label="Comment"
              maxLength={500}
              className="input mb-4 min-h-24"
              disabled={!isAuthenticated}
            />
            {commentError && (
              <p role="alert" className="mb-3 text-sm text-red-600">
                {commentError}
              </p>
            )}
            <button type="submit" className="btn-primary disabled:opacity-50" disabled={!isAuthenticated || !comment.trim() || posting}>
              {posting ? 'Posting...' : 'Post Comment'}
            </button>
          </form>

          {recipe.comments?.length > 0 ? (
            <div className="space-y-4">
              {recipe.comments.map((c, index) => (
                <div key={c._id ?? index} className="card">
                  <div className="mb-2 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-savora-green-100">
                      <span className="font-semibold text-savora-green-600">{commenterName(c)?.charAt(0) || 'U'}</span>
                    </div>
                    <div>
                      <p className="font-medium text-savora-brown-800">{commenterName(c) || 'Anonymous'}</p>
                      <p className="text-xs text-savora-brown-400">{new Date(c.createdAt).toLocaleDateString()}</p>
                    </div>
                  </div>
                  <p className="text-savora-brown-600">{c.text}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-8 text-center text-savora-brown-400">No comments yet. Be the first to share your thoughts!</p>
          )}
        </div>
      </motion.article>
    </div>
  );
}
