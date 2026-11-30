'use client';

import { CheckCircle2, ListPlus, Minus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Button, Card, Select } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError } from '@/lib/client/api';
import type { RecipeDTO } from '@/types/recipe';
import { listHref, shoppingApi } from '../client';

/**
 * Recipe page card: "Add ingredients to shopping list" with a servings stepper and a target list
 * (a new list, or one of your active lists). Guests see a login prompt and trigger no requests.
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const { user, loading } = useAuth();
  const { mutate: globalMutate } = useSWRConfig();
  const [servings, setServings] = useState(Math.max(1, Math.round(recipe.servings || 1)));
  const [target, setTarget] = useState('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  // `null` key while logged out: no request, no 401, no refresh churn on public recipe pages
  const lists = useSWR(user ? ['shopping-lists', 'active'] : null, () => shoppingApi.lists('active'), { revalidateOnFocus: false });

  if (loading) return null;

  if (!user) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
            <ListPlus className="h-5 w-5 text-savora-green-600" aria-hidden /> Shopping list
          </h3>
          <p className="text-sm text-savora-brown-500">Log in to add these ingredients to a smart shopping list.</p>
        </div>
        <Button href={`/login?next=${encodeURIComponent(`/recipes/${recipe._id}`)}`} variant="secondary" size="sm">
          Log in to add
        </Button>
      </Card>
    );
  }

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { recipeIds: [recipe._id], servings: { [recipe._id]: servings } };
      const list = target === 'new' ? await shoppingApi.generate({ source: 'recipes', ...body, name: recipe.title.slice(0, 70) }) : await shoppingApi.addRecipes(target, body);
      setAdded({ id: list._id, name: list.name });
      void globalMutate((key) => Array.isArray(key) && (key[0] === 'shopping-lists' || (key[0] === 'shopping-list' && key[1] === list._id)));
    } catch (e) {
      setError(e instanceof ApiClientError || e instanceof Error ? e.message : 'Could not add the ingredients');
    } finally {
      setBusy(false);
    }
  };

  const options = [{ value: 'new', label: 'New shopping list' }, ...(lists.data ?? []).map((l) => ({ value: l._id, label: `Add to: ${l.name}` }))];

  return (
    <Card>
      <h3 className="mb-1 flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
        <ListPlus className="h-5 w-5 text-savora-green-600" aria-hidden /> Shopping list
      </h3>
      <p className="mb-4 text-sm text-savora-brown-500">
        Add the {recipe.ingredients.length} ingredients, scaled to your servings. We skip what is already in your pantry.
      </p>

      {added ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-savora-green-50 p-4 text-savora-green-800">
          <CheckCircle2 className="h-5 w-5" aria-hidden />
          <span className="flex-1 text-sm font-medium">Added to &quot;{added.name}&quot;</span>
          <Link href={listHref(added.id)} className="text-sm font-semibold underline">
            View list
          </Link>
          <button type="button" className="text-sm underline" onClick={() => setAdded(null)}>
            Add again
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <span className="label">Servings</span>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Fewer servings" onClick={() => setServings((s) => Math.max(1, s - 1))} className="rounded-lg bg-savora-beige-100 p-2.5 hover:bg-savora-beige-200">
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-8 text-center font-semibold text-savora-brown-800" aria-live="polite">{servings}</span>
              <button type="button" aria-label="More servings" onClick={() => setServings((s) => Math.min(50, s + 1))} className="rounded-lg bg-savora-beige-100 p-2.5 hover:bg-savora-beige-200">
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="min-w-48 flex-1">
            <Select label="Add to" options={options} value={target} onChange={(e) => setTarget(e.target.value)} />
          </div>
          <Button onClick={() => void add()} loading={busy} leftIcon={<ListPlus className="h-4 w-4" />}>
            Add ingredients
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}
    </Card>
  );
}
