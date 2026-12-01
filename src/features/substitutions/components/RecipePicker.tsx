'use client';

import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { useDebounce } from '@/hooks/useDebounce';
import { apiFetch } from '@/lib/client/api';
import type { RecipeDTO } from '@/types/recipe';
import { EmptyState, Spinner, cx } from './ui';

export interface PickedRecipe {
  _id: string;
  title: string;
  servings: number;
  category?: string;
}

interface ListResponse {
  recipes: RecipeDTO[];
}

/** Search the recipe catalogue (GET /api/recipes) and pick one to transform. Also resolves a `?recipe=<id>` deep link. */
export default function RecipePicker({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (recipe: PickedRecipe) => void;
}) {
  const [text, setText] = useState('');
  const search = useDebounce(text.trim(), 250);

  const list = useSWR<ListResponse>(['subs-recipes', search], () => apiFetch<ListResponse>('/recipes', { query: { search: search || undefined, limit: 12 } }), {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });

  // deep link: resolve the selected id to a title so the panel can render
  const one = useSWR<{ recipe: RecipeDTO }>(selectedId ? ['subs-recipe', selectedId] : null, () => apiFetch<{ recipe: RecipeDTO }>(`/recipes/${selectedId}`), {
    revalidateOnFocus: false,
  });
  useEffect(() => {
    const r = one.data?.recipe;
    if (r && r._id === selectedId) onSelect({ _id: r._id, title: r.title, servings: r.servings, category: r.category });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one.data]);

  const recipes = list.data?.recipes ?? [];
  return (
    <div className="rounded-2xl bg-white p-5 shadow-soft">
      <label htmlFor="subs-recipe-search" className="label">
        Choose a recipe to transform
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" aria-hidden />
        <input
          id="subs-recipe-search"
          className="input pl-12"
          placeholder="Search recipes (pancakes, curry, salad...)"
          value={text}
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="mt-3" aria-live="polite">
        {list.isLoading && (
          <div className="flex items-center gap-3 py-4 text-sm text-savora-brown-500">
            <Spinner size="sm" /> Loading recipes...
          </div>
        )}
        {list.error && !list.isLoading && (
          <EmptyState
            title="Could not load recipes"
            description="Check your connection and try again."
            action={
              <button className="btn-secondary" onClick={() => list.mutate()}>
                Retry
              </button>
            }
          />
        )}
        {!list.isLoading && !list.error && recipes.length === 0 && <p className="py-4 text-sm text-savora-brown-400">No recipes match that search.</p>}
        <ul className="grid gap-2 sm:grid-cols-2">
          {recipes.map((r) => (
            <li key={r._id}>
              <button
                type="button"
                onClick={() => onSelect({ _id: r._id, title: r.title, servings: r.servings, category: r.category })}
                aria-pressed={selectedId === r._id}
                className={cx(
                  'flex w-full items-center gap-3 rounded-xl border p-2 text-left transition-colors',
                  selectedId === r._id ? 'border-savora-green-400 bg-savora-green-50' : 'border-savora-beige-200 hover:bg-savora-beige-100'
                )}
              >
                <img src={r.image?.url} alt={r.title} className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-savora-brown-800">{r.title}</span>
                  <span className="block truncate text-xs text-savora-brown-400">
                    {r.category} · {r.ingredients?.length ?? 0} ingredients
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
