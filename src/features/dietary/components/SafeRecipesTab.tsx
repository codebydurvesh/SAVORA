'use client';

import { motion } from 'framer-motion';
import { Clock, RefreshCw, Search, ShieldCheck, UtensilsCrossed } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import useSWR from 'swr';
import { Button, Card, EmptyState, Input, Select, SmartImage } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { RECIPE_CATEGORIES } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { listSafeRecipes } from '../client';
import type { SafeRecipesQuery } from '../client';
import { ALLERGEN_META, DIET_META, DIET_ORDER, intoleranceLabel } from '../data/allergen-meta';
import { useProfile } from '../hooks/useProfile';
import { hasConstraints } from '../lib/profile';
import type { DietId, SafeRecipe } from '../types';
import { AllergenIcon, Chip, Disclaimer, ScoreRing, Skeleton, VerdictBadge } from './ui';

function RecipeCard({ recipe }: { recipe: SafeRecipe }) {
  return (
    <motion.article initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-2xl bg-white shadow-soft transition-shadow hover:shadow-soft-lg">
      <Link href={`/recipes/${recipe._id}`} className="block">
        <SmartImage src={recipe.image.url} alt={recipe.title} className="h-36 w-full object-cover" />
      </Link>
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link href={`/recipes/${recipe._id}`} className="line-clamp-2 font-serif text-lg font-semibold text-savora-brown-800 hover:text-savora-green-600">
              {recipe.title}
            </Link>
            <p className="mt-1 flex items-center gap-2 text-xs text-savora-brown-400">
              <span>{recipe.category}</span>
              <span className="inline-flex items-center gap-0.5">
                <Clock className="h-3 w-3" aria-hidden /> {recipe.prepTime + recipe.cookTime} min
              </span>
              {recipe.calories !== undefined && <span>{recipe.calories} kcal</span>}
            </p>
          </div>
          <ScoreRing score={recipe.safety.score} verdict={recipe.safety.verdict} size={52} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={recipe.safety.verdict} />
          <span className="inline-flex gap-0.5 text-sm">
            {recipe.allergens.slice(0, 5).map((a) => (
              <AllergenIcon key={a} id={a} />
            ))}
          </span>
        </div>
        {recipe.safety.top && <p className="mt-2 line-clamp-2 text-xs text-savora-brown-500">{recipe.safety.top}</p>}
      </div>
    </motion.article>
  );
}

/** "Safe for me" recipe browser: Mongo pushdown + live re-verification (safe mode) or scored list (all mode). */
export default function SafeRecipesTab({ onGoProfile }: { onGoProfile: () => void }) {
  const { profile } = useProfile();
  const [q, setQ] = useState<SafeRecipesQuery>({ mode: 'safe', sort: 'newest', page: 1, limit: 12 });
  const [search, setSearch] = useState('');
  const patch = (p: Partial<SafeRecipesQuery>) => setQ((cur) => ({ ...cur, ...p, page: p.page ?? 1 }));

  const key = ['dietary-recipes', JSON.stringify(q), JSON.stringify(profile)];
  const { data, error, isLoading, mutate } = useSWR(profile ? key : null, () => listSafeRecipes(q), { keepPreviousData: true, revalidateOnFocus: false });

  const constrained = hasConstraints(profile);
  const diet: DietId | 'none' = q.diet ?? profile?.dietType ?? 'none';

  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2" aria-label="Your active constraints">
          <span className="text-sm font-medium text-savora-brown-700">Active constraints:</span>
          {diet !== 'none' && (
            <Chip tone="green">
              {DIET_META[diet].label}
              {q.diet ? ' (what-if)' : ''}
            </Chip>
          )}
          {profile?.allergens.map((a) => (
            <Chip key={a} tone="red">
              <AllergenIcon id={a} /> {ALLERGEN_META[a].label}
            </Chip>
          ))}
          {profile?.intolerances.map((i) => (
            <Chip key={i} tone="amber" className="opacity-80" >
              {intoleranceLabel(i)} (soft)
            </Chip>
          ))}
          {profile?.dislikedIngredients.map((d) => (
            <Chip key={d}>no {d}</Chip>
          ))}
          {!constrained && <span className="text-sm text-savora-brown-500">None yet.</span>}
          <button type="button" onClick={onGoProfile} className="link ml-auto text-sm">
            Edit profile
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Mode">
          {([['safe', 'Safe only'], ['all', 'All with scores']] as const).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={q.mode === m} onClick={() => patch({ mode: m })} className={cn('rounded-full px-4 py-1.5 text-sm font-medium transition-colors', q.mode === m ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}>
              {label}
            </button>
          ))}
          <span className="text-xs text-savora-brown-400">{q.mode === 'safe' ? 'Hides recipes with your allergens, diet breaks and dislikes.' : 'Shows every recipe with its score.'}</span>
        </div>

        <form
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            patch({ search: search.trim() || undefined });
          }}
        >
          <Input label="Search" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => patch({ search: search.trim() || undefined })} placeholder="Recipe or ingredient" icon={<Search className="h-4 w-4" aria-hidden />} maxLength={60} />
          <Select label="Category" value={q.category ?? ''} onChange={(e) => patch({ category: e.target.value || undefined })} placeholder="All categories" options={[...RECIPE_CATEGORIES]} />
          <Select label="Try a diet (not saved)" value={q.diet ?? ''} onChange={(e) => patch({ diet: (e.target.value || undefined) as DietId | undefined })} placeholder="My profile diet" options={DIET_ORDER.map((d) => ({ value: d, label: DIET_META[d].label }))} />
          {q.mode === 'all' ? (
            <Select label="Sort" value={q.sort ?? 'newest'} onChange={(e) => patch({ sort: e.target.value as 'newest' | 'safety' })} options={[{ value: 'newest', label: 'Newest' }, { value: 'safety', label: 'Safest first' }]} />
          ) : (
            <div />
          )}
          <label className="flex items-center gap-2 text-sm text-savora-brown-600 sm:col-span-2">
            <input type="checkbox" checked={!!q.strictIntolerances} onChange={(e) => patch({ strictIntolerances: e.target.checked })} className="h-4 w-4 accent-savora-green-600" />
            Treat my intolerances as hard filters
          </label>
          <label className="flex items-center gap-3 text-sm text-savora-brown-600 sm:col-span-2">
            Min score {q.minScore ?? 0}
            <input type="range" min={0} max={100} step={5} value={q.minScore ?? 0} onChange={(e) => patch({ minScore: Number(e.target.value) || undefined })} className="flex-1 accent-savora-green-600" aria-label="Minimum safety score" />
          </label>
        </form>
      </Card>

      {!constrained && !isLoading && (
        <Card className="flex flex-wrap items-center justify-between gap-3 !bg-savora-green-50">
          <p className="text-sm text-savora-green-800">Your profile has no diet, allergens or dislikes yet, so nothing is filtered. Set it up to get a personal safe list.</p>
          <Button size="sm" onClick={onGoProfile}>
            Set up my profile
          </Button>
        </Card>
      )}

      {error && !data ? (
        <Card>
          <EmptyState
            icon={UtensilsCrossed}
            title="Could not load recipes"
            description={error instanceof ApiClientError ? error.message : 'Something went wrong.'}
            action={
              <Button onClick={() => mutate()} leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}>
                Try again
              </Button>
            }
          />
        </Card>
      ) : isLoading && !data ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading recipes">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      ) : data && data.recipes.length === 0 ? (
        <Card>
          <EmptyState
            icon={ShieldCheck}
            title={q.mode === 'safe' ? 'Nothing safe matches' : 'No recipes match'}
            description={q.mode === 'safe' ? 'Every recipe on this page conflicts with your profile or filters. Relax a filter or look at all recipes with their scores.' : 'Try a different search or category.'}
            action={q.mode === 'safe' ? <Button onClick={() => patch({ mode: 'all', sort: 'safety' })}>Show all with scores</Button> : undefined}
          />
        </Card>
      ) : data ? (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {data.recipes.map((r) => (
              <RecipeCard key={r._id} recipe={r} />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-savora-brown-500">
            <span>
              {data.recipes.length} shown of {data.pagination.total}
              {data.filter.droppedByVerification > 0 && (
                <span title="The stored allergen tags of these recipes were out of date; the live check caught them"> · {data.filter.droppedByVerification} removed by the live re-check</span>
              )}
            </span>
            {data.pagination.pages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={q.page === 1} onClick={() => patch({ page: (q.page ?? 1) - 1 })}>
                  Previous
                </Button>
                <span>
                  Page {data.pagination.page} / {data.pagination.pages}
                </span>
                <Button variant="outline" size="sm" disabled={(q.page ?? 1) >= data.pagination.pages} onClick={() => patch({ page: (q.page ?? 1) + 1 })}>
                  Next
                </Button>
              </span>
            )}
          </div>
        </>
      ) : null}
      <Disclaimer />
    </div>
  );
}
