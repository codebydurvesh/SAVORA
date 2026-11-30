'use client';

import { motion } from 'framer-motion';
import { ChevronDown, Flame, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, Spinner } from '@/components/ui';
import { scaleNutrients } from '@/lib/food/nutrients';
import { cn } from '@/lib/utils';
import type { RecipeDTO } from '@/types/recipe';
import { useRecipeAnalysis } from '../hooks/useNutrition';
import IngredientTable from './IngredientTable';
import LogToDiary from './LogToDiary';
import MacroDonut from './MacroDonut';
import NutriScoreBadge, { NutriScoreBreakdown } from './NutriScoreBadge';
import NutritionFactsLabel from './NutritionFactsLabel';
import ServingsScaler from './ServingsScaler';

/**
 * "Nutrition" card in the recipe page's Smart tools section: kcal / serving, macro donut, Nutri-Score, servings scaler,
 * the full Nutrition Facts label + ingredient breakdown on demand, and "Add to today's log".
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const hasIngredients = Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0;
  const { data, error, isLoading, mutate } = useRecipeAnalysis(hasIngredients ? recipe._id : null);
  const [portion, setPortion] = useState(1);
  const [open, setOpen] = useState(false);

  if (!hasIngredients) return null;

  // instant placeholder from the stored nutrition while the analysis loads
  const stored = recipe.nutrition?.perServing;
  const per = data?.perServing ?? stored;
  const eaten = per ? scaleNutrients(per, portion) : null;

  return (
    <Card className="space-y-5" aria-labelledby="nutrition-slot-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="nutrition-slot-heading" className="flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
          <Flame className="h-5 w-5 text-amber-500" aria-hidden /> Nutrition
        </h3>
        {data && (
          <Badge variant="beige" title="Calculated with the built-in food database">
            {data.meta.engine === 'ai' ? <><Sparkles className="h-3 w-3" aria-hidden /> AI</> : 'Smart rules'}
          </Badge>
        )}
      </div>

      {error && !per ? (
        <div role="alert" className="text-sm text-savora-brown-500">
          Nutrition could not be loaded. <button type="button" onClick={() => mutate()} className="text-savora-green-600 underline">Try again</button>
        </div>
      ) : !per ? (
        <Spinner size="md" className="justify-start py-4" label="Loading nutrition" />
      ) : (
        <>
          <div className="grid items-center gap-5 sm:grid-cols-[auto,1fr]">
            <MacroDonut protein={per.protein} carbs={per.carbs} fat={per.fat} calories={per.calories} size={130} hideLegend />
            <div className="space-y-3">
              <p className="text-savora-brown-600">
                <span className="text-3xl font-bold text-savora-brown-800">{Math.round(per.calories)}</span> kcal per serving
                <span className="text-sm text-savora-brown-400"> (recipe makes {data?.servings ?? (recipe.servings || 1)})</span>
              </p>
              <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-savora-brown-600">
                <div><dt className="inline text-savora-brown-400">Protein </dt><dd className="inline font-semibold">{Math.round(per.protein)} g</dd></div>
                <div><dt className="inline text-savora-brown-400">Carbs </dt><dd className="inline font-semibold">{Math.round(per.carbs)} g</dd></div>
                <div><dt className="inline text-savora-brown-400">Fat </dt><dd className="inline font-semibold">{Math.round(per.fat)} g</dd></div>
                <div><dt className="inline text-savora-brown-400">Fibre </dt><dd className="inline font-semibold">{Math.round(per.fiber)} g</dd></div>
              </dl>
              {data?.nutriScore ? (
                <div className="flex items-center gap-3"><NutriScoreBadge grade={data.nutriScore.grade} /><span className="text-xs text-savora-brown-400">per 100 g of the finished dish</span></div>
              ) : (
                data && <p className="text-xs text-savora-brown-400">Nutri-Score is hidden: not enough recognised ingredients.</p>
              )}
              {data && data.coverage.score < 0.9 && (
                <p className={cn('text-xs', data.coverage.score < 0.6 ? 'text-red-600' : 'text-amber-700')}>
                  {data.coverage.score < 0.6 ? 'Incomplete data' : 'Approximate'} - {Math.round(data.coverage.score * 100)}% of the recipe was matched.
                </p>
              )}
            </div>
          </div>

          {eaten && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-savora-beige-100 pt-4">
              <ServingsScaler value={portion} onChange={setPortion} label="Servings" />
              <p className="text-sm text-savora-brown-500">
                {portion} serving{portion === 1 ? '' : 's'} = <strong>{Math.round(eaten.calories)} kcal</strong>
              </p>
            </div>
          )}

          <LogToDiary recipeId={recipe._id} name={recipe.title} portion={portion} />

          <div className="border-t border-savora-beige-100 pt-3">
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between text-sm font-medium text-savora-green-700">
              <span>{open ? 'Hide' : 'Show'} full Nutrition Facts &amp; ingredient breakdown</span>
              <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
            </button>
            {open && data && (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-4 grid gap-6 md:grid-cols-[360px,1fr]">
                <div className="space-y-4">
                  <NutritionFactsLabel perServing={data.perServing} servingGrams={data.servingGrams} servings={data.servings} portion={portion} coverage={data.coverage} />
                  {data.nutriScore && <NutriScoreBreakdown result={data.nutriScore} />}
                </div>
                <IngredientTable items={data.items} />
              </motion.div>
            )}
            {open && !data && <Spinner size="sm" className="justify-start py-3" />}
          </div>

          <p className="text-xs text-savora-brown-400">
            Estimates from the ingredient list. <Link href={`/nutrition?tab=analyze&recipe=${recipe._id}`} className="text-savora-green-600 underline">Open in the analyzer</Link>
            {isLoading ? ' - refreshing...' : ''}
          </p>
        </>
      )}
    </Card>
  );
}
