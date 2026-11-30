'use client';

import { motion } from 'framer-motion';
import { Check, Heart, MessageCircle, Share2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AiBadge, Badge, SmartImage } from '@/components/ui';
import DietaryCardBadges from '@/features/dietary/components/RecipeCardBadges';
import NutritionCardBadges from '@/features/nutrition/components/RecipeCardBadges';
import { authorName, totalMinutes } from '@/lib/recipe-utils';
import type { RecipeDTO } from '@/types/recipe';

export interface RecipeCardProps {
  recipe: RecipeDTO;
  liked: boolean;
  isAuthenticated: boolean;
  onLike: (recipeId: string) => void;
  onRequireLogin: () => void;
}

/** Recipe card used on the Recipes list. */
export default function RecipeCard({ recipe, liked, isAuthenticated, onLike, onRequireLogin }: RecipeCardProps) {
  const [copied, setCopied] = useState(false);

  const handleLike = () => {
    if (!isAuthenticated) {
      onRequireLogin();
      return;
    }
    onLike(recipe._id);
  };

  const handleShare = async () => {
    const url = `${window.location.origin}/recipes/${recipe._id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: recipe.title, text: recipe.description, url });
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
      }
    }
  };

  const author = authorName(recipe);

  return (
    <motion.article
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="card overflow-hidden transition-all duration-300 hover:shadow-soft-lg"
    >
      <div className="flex flex-col gap-6 sm:flex-row">
        {/* Content - left side */}
        <div className="flex flex-1 flex-col justify-between">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-savora-green-50 px-3 py-1 text-xs font-medium text-savora-green-600">
                {recipe.category}
              </span>
              {recipe.dietType && (
                <span className="rounded-full bg-savora-beige-100 px-3 py-1 text-xs font-medium text-savora-brown-600">
                  {recipe.dietType}
                </span>
              )}
              {recipe.source === 'ai' && <AiBadge />}
              {recipe.variantOf && <Badge variant="violet">Variant</Badge>}
              <span className="text-xs text-savora-brown-400">{totalMinutes(recipe)} min</span>
            </div>

            <Link href={`/recipes/${recipe._id}`}>
              <h3 className="mb-2 text-xl font-serif font-semibold text-savora-brown-800 transition-colors hover:text-savora-green-600">
                {recipe.title}
              </h3>
            </Link>

            <p className="line-clamp-2 text-sm leading-relaxed text-savora-brown-500">{recipe.description}</p>

            {/* Smart badges from the dietary / nutrition features */}
            <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
              <DietaryCardBadges recipe={recipe} />
              <NutritionCardBadges recipe={recipe} />
            </div>

            {author && (
              <p className="mt-2 text-xs text-savora-brown-400">
                by <span className="font-medium text-savora-green-600">{author}</span>
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="mt-4 flex items-center gap-4 border-t border-savora-beige-200 pt-4">
            <button
              type="button"
              onClick={handleLike}
              aria-pressed={liked}
              className={`flex items-center gap-1.5 text-sm transition-colors ${
                liked ? 'text-red-500' : 'text-savora-brown-400 hover:text-red-500'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
              <span>{recipe.likes?.length || 0}</span>
            </button>

            <Link
              href={`/recipes/${recipe._id}`}
              className="flex items-center gap-1.5 text-sm text-savora-brown-400 transition-colors hover:text-savora-green-600"
            >
              <MessageCircle className="h-4 w-4" />
              <span>{recipe.comments?.length || 0}</span>
            </Link>

            <button
              type="button"
              onClick={handleShare}
              className="flex items-center gap-1.5 text-sm text-savora-brown-400 transition-colors hover:text-savora-green-600"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-green-500" />
                  <span className="text-green-500">Copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="h-4 w-4" />
                  <span>Share</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Image - right side */}
        <Link href={`/recipes/${recipe._id}`} className="flex-shrink-0 sm:h-48 sm:w-60">
          <SmartImage
            src={recipe.image?.url}
            alt={recipe.title}
            className="h-48 w-full rounded-xl object-cover sm:h-full"
          />
        </Link>
      </div>
    </motion.article>
  );
}
