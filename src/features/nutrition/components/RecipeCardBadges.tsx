'use client';

import { Flame } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RecipeDTO } from '@/types/recipe';
import type { RecipeBadgeData } from '../lib/recipe-score';
import { NutriScorePill } from './NutriScoreBadge';

/**
 * Small pills on every recipe card: "<kcal> kcal / serving" + the Nutri-Score letter.
 * No per-card request: the stored `recipe.nutrition` is an instant placeholder, then the lazily loaded
 * `lib/recipe-score` chunk (it contains the food catalogue) runs the SAME pure analyzer the API uses, so the
 * card, the detail page and the food log always agree. Renders nothing when the recipe has no usable data.
 */
export default function RecipeCardBadges({ recipe }: { recipe: RecipeDTO }) {
  const [data, setData] = useState<RecipeBadgeData | null>(null);
  const key = `${recipe._id}:${recipe.updatedAt ?? ''}:${recipe.ingredients?.length ?? 0}`;

  useEffect(() => {
    let alive = true;
    import('../lib/recipe-score')
      .then((m) => {
        if (alive) setData(m.recipeBadgeData({ ingredients: recipe.ingredients, servings: recipe.servings, category: recipe.category }, key));
      })
      .catch(() => undefined); // keep the stored placeholder
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures every field the analysis depends on
  }, [key]);

  const kcal = data?.caloriesPerServing ?? (recipe.nutrition?.perServing?.calories !== undefined ? Math.round(recipe.nutrition.perServing.calories) : undefined);
  if (kcal === undefined) return null;

  return (
    <>
      <span
        className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-savora-brown-600 ring-1 ring-savora-beige-300"
        title="Estimated calories per serving"
      >
        <Flame className="h-3 w-3 text-amber-500" aria-hidden /> {kcal} kcal
      </span>
      {data?.nutriScore && <NutriScorePill grade={data.nutriScore.grade} />}
    </>
  );
}
