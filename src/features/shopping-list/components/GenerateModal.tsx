'use client';

import { CalendarDays, Minus, Plus, Search, X } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Button, EmptyState, Input, Modal, Spinner, Tabs, useToast } from '@/components/ui';
import { useDebounce } from '@/hooks/useDebounce';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { shoppingApi } from '../client';
import type { RecipeLite, ShoppingListDTO } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (list: ShoppingListDTO) => void;
  /** open on the "From recipes" tab (e.g. from the empty state) */
  initialTab?: 'meal_plan' | 'recipes';
}

type Picked = Map<string, { recipe: RecipeLite; servings: number }>;

/** Generate a list from a meal plan or from a handful of recipes. */
export default function GenerateModal({ open, onClose, onCreated, initialTab = 'meal_plan' }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<'meal_plan' | 'recipes'>(initialTab);
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 250);
  const [plan, setPlan] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked>(new Map());
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [applyPantry, setApplyPantry] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data, error: loadError, isLoading, mutate } = useSWR(open ? ['sl-sources', dq] : null, () => shoppingApi.sources(dq || undefined), { revalidateOnFocus: false, keepPreviousData: true });

  const toggle = (r: RecipeLite) =>
    setPicked((p) => {
      const n = new Map(p);
      if (n.has(r._id)) n.delete(r._id);
      else if (n.size < 20) n.set(r._id, { recipe: r, servings: r.servings });
      return n;
    });
  const setServings = (id: string, delta: number) =>
    setPicked((p) => {
      const n = new Map(p);
      const cur = n.get(id);
      if (cur) n.set(id, { ...cur, servings: Math.min(50, Math.max(1, cur.servings + delta)) });
      return n;
    });

  const ready = tab === 'meal_plan' ? !!plan : picked.size > 0;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const common = { name: name.trim() || undefined, budget: Number(budget) > 0 ? Number(budget) : undefined, applyPantry };
      const list =
        tab === 'meal_plan'
          ? await shoppingApi.generate({ source: 'meal_plan', mealPlanId: plan as string, ...common })
          : await shoppingApi.generate({
              source: 'recipes',
              recipeIds: [...picked.keys()],
              servings: Object.fromEntries([...picked].map(([id, v]) => [id, v.servings])),
              ...common,
            });
      const warnings = list.generation?.warnings.length ?? 0;
      toast.success('Shopping list ready', warnings ? `${warnings} note${warnings === 1 ? '' : 's'} to review.` : undefined);
      onCreated(list);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate the list');
    } finally {
      setBusy(false);
    }
  };

  const recipeButton = (r: RecipeLite) => (
    <button
      key={r._id}
      type="button"
      onClick={() => toggle(r)}
      aria-pressed={picked.has(r._id)}
      className={cn(
        'rounded-full border px-3 py-1.5 text-sm transition-colors',
        picked.has(r._id) ? 'border-savora-green-500 bg-savora-green-50 text-savora-green-700' : 'border-savora-beige-300 text-savora-brown-600 hover:bg-savora-beige-100'
      )}
    >
      {r.title}
    </button>
  );

  return (
    <Modal open={open} onClose={onClose} title="Generate a shopping list" description="Quantities are merged across recipes, scaled to your servings and checked against your pantry." size="lg">
      <Tabs
        className="mb-4"
        ariaLabel="List source"
        tabs={[
          { id: 'meal_plan', label: 'From meal plan', icon: <CalendarDays className="h-4 w-4" aria-hidden /> },
          { id: 'recipes', label: 'From recipes', badge: picked.size ? <span className="rounded-full bg-savora-green-100 px-2 text-xs text-savora-green-700">{picked.size}</span> : undefined },
        ]}
        active={tab}
        onChange={(id) => setTab(id as 'meal_plan' | 'recipes')}
      />

      <div className="max-h-[46vh] min-h-40 overflow-auto pr-1">
        {isLoading && !data && <Spinner className="py-10" />}
        {loadError && (
          <EmptyState title="Could not load your plans and recipes" action={<Button variant="secondary" size="sm" onClick={() => void mutate()}>Try again</Button>} className="!py-6" />
        )}

        {data && tab === 'meal_plan' &&
          (data.mealPlans.length === 0 ? (
            <EmptyState icon={CalendarDays} title="No meal plans yet" description="Plan a week in the Meal Planner, or build a list from recipes instead." className="!py-6" action={<Button variant="secondary" size="sm" onClick={() => setTab('recipes')}>Pick recipes</Button>} />
          ) : (
            <ul className="space-y-2" role="radiogroup" aria-label="Meal plans">
              {data.mealPlans.map((p) => (
                <li key={p._id}>
                  <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-3', plan === p._id ? 'border-savora-green-500 bg-savora-green-50' : 'border-savora-beige-200 hover:bg-savora-beige-50')}>
                    <input type="radio" name="plan" checked={plan === p._id} onChange={() => setPlan(p._id)} className="accent-savora-green-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-savora-brown-800">{p.name}</span>
                      <span className="text-sm text-savora-brown-500">
                        Week of {formatDate(p.weekStart)} · {p.mealCount} recipe meal{p.mealCount === 1 ? '' : 's'}
                        {p.budget ? ` · budget ${formatCurrency(p.budget)}` : ''}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ))}

        {data && tab === 'recipes' && (
          <div className="space-y-4">
            <Input icon={<Search className="h-5 w-5" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search recipes..." aria-label="Search recipes" />
            {data.favorites.length > 0 && !q && (
              <div>
                <p className="mb-2 text-sm font-medium text-savora-brown-600">Your favourites</p>
                <div className="flex flex-wrap gap-2">{data.favorites.map(recipeButton)}</div>
              </div>
            )}
            <div>
              <p className="mb-2 text-sm font-medium text-savora-brown-600">{q ? 'Results' : 'Recipes'}</p>
              {data.recipes.length === 0 ? <p className="text-sm text-savora-brown-400">No recipes match &quot;{q}&quot;.</p> : <div className="flex flex-wrap gap-2">{data.recipes.map(recipeButton)}</div>}
            </div>
            {picked.size > 0 && (
              <div>
                <p className="mb-2 text-sm font-medium text-savora-brown-600">Servings to cook</p>
                <ul className="space-y-2">
                  {[...picked.values()].map(({ recipe, servings }) => (
                    <li key={recipe._id} className="flex items-center gap-3 rounded-xl bg-savora-beige-50 px-3 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm text-savora-brown-700">{recipe.title}</span>
                      <button type="button" aria-label={`Fewer servings of ${recipe.title}`} onClick={() => setServings(recipe._id, -1)} className="rounded-lg bg-white p-1.5 shadow-soft"><Minus className="h-4 w-4" /></button>
                      <span className="w-6 text-center text-sm font-medium" aria-live="polite">{servings}</span>
                      <button type="button" aria-label={`More servings of ${recipe.title}`} onClick={() => setServings(recipe._id, 1)} className="rounded-lg bg-white p-1.5 shadow-soft"><Plus className="h-4 w-4" /></button>
                      <button type="button" aria-label={`Remove ${recipe.title}`} onClick={() => toggle(recipe)} className="rounded-lg p-1.5 text-savora-brown-400 hover:text-red-600"><X className="h-4 w-4" /></button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Input label="List name (optional)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekend cooking" />
        <Input label="Budget in rupees (optional)" type="number" min={0} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g. 1500" />
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-savora-brown-600">
        <input type="checkbox" checked={applyPantry} onChange={(e) => setApplyPantry(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
        Subtract what is already in my pantry
      </label>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void submit()} loading={busy} disabled={!ready}>
          Generate list
        </Button>
      </div>
    </Modal>
  );
}
