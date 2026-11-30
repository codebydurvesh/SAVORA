'use client';

import { Apple, ChefHat, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Input, Modal, Select, Spinner, Tabs, useToast } from '@/components/ui';
import useDebounce from '@/hooks/useDebounce';
import { scaleNutrients } from '@/lib/food/nutrients';
import { nutritionApi } from '../client';
import { MEALS, type FoodHit, type Meal, type RecipeHit } from '../types';

type Selection = { type: 'food'; hit: FoodHit } | { type: 'recipe'; hit: RecipeHit } | null;

interface Props {
  open: boolean;
  onClose: () => void;
  date: string;
  defaultMeal: Meal;
  onAdded: () => void;
}

const MEAL_OPTIONS = MEALS.map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }));
const n = (s: string) => {
  const v = parseFloat(s);
  return Number.isFinite(v) && v >= 0 ? v : 0;
};

export default function AddEntryDialog({ open, onClose, date, defaultMeal, onAdded }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<'search' | 'custom'>('search');
  const [meal, setMeal] = useState<Meal>(defaultMeal);
  const [query, setQuery] = useState('');
  const debounced = useDebounce(query, 250);
  const [foods, setFoods] = useState<FoodHit[]>([]);
  const [recipes, setRecipes] = useState<RecipeHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [sel, setSel] = useState<Selection>(null);
  const [amount, setAmount] = useState('1');
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState({ name: '', kcal: '', p: '', c: '', f: '', servings: '1' });

  useEffect(() => {
    if (open) {
      setMeal(defaultMeal);
      setSel(null);
      setQuery('');
    }
  }, [open, defaultMeal]);

  useEffect(() => {
    if (!open || debounced.trim().length < 2) {
      setFoods([]);
      setRecipes([]);
      return;
    }
    const ctl = new AbortController();
    setSearching(true);
    nutritionApi
      .search(debounced.trim(), ctl.signal)
      .then((r) => {
        setFoods(r.foods);
        setRecipes(r.recipes);
      })
      .catch(() => undefined)
      .finally(() => setSearching(false));
    return () => ctl.abort();
  }, [debounced, open]);

  const pick = (s: Selection) => {
    setSel(s);
    setAmount(s?.type === 'food' ? String(s.hit.pieceGrams ?? 100) : '1');
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (tab === 'search' && sel?.type === 'recipe') await nutritionApi.addEntry({ source: 'recipe', date, meal, recipeId: sel.hit._id, servings: Math.max(0.25, n(amount)) });
      else if (tab === 'search' && sel?.type === 'food') await nutritionApi.addEntry({ source: 'food', date, meal, foodId: sel.hit.id, grams: Math.max(1, n(amount)) });
      else
        await nutritionApi.addEntry({
          source: 'custom',
          date,
          meal,
          name: custom.name.trim(),
          servings: Math.max(0.25, n(custom.servings) || 1),
          nutrients: { calories: n(custom.kcal), protein: n(custom.p), carbs: n(custom.c), fat: n(custom.f) },
        });
      toast.success('Added to your log');
      onAdded();
      onClose();
    } catch (e) {
      toast.error('Could not add entry', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const customValid = custom.name.trim().length > 0 && custom.kcal !== '';
  const preview = sel?.type === 'food' ? scaleNutrients(sel.hit.per100g, n(amount) / 100) : null;

  return (
    <Modal open={open} onClose={onClose} title="Add to your log" size="lg">
      <Tabs
        className="mb-5"
        active={tab}
        onChange={(t) => setTab(t as 'search' | 'custom')}
        tabs={[
          { id: 'search', label: 'Search foods & recipes', icon: <Search className="h-4 w-4" /> },
          { id: 'custom', label: 'Custom entry', icon: <Apple className="h-4 w-4" /> },
        ]}
      />

      {tab === 'search' ? (
        <div className="space-y-4">
          <Input label="Search" icon={<Search className="h-4 w-4" />} value={query} onChange={(e) => { setQuery(e.target.value); setSel(null); }} placeholder="e.g. paneer, banana, pancakes" autoFocus />
          {searching && <Spinner size="sm" className="justify-start" />}
          {!sel && (foods.length > 0 || recipes.length > 0) && (
            <div className="max-h-64 space-y-3 overflow-auto">
              {recipes.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-savora-brown-400"><ChefHat className="h-3.5 w-3.5" /> Recipes</p>
                  <ul className="divide-y divide-savora-beige-100 rounded-xl border border-savora-beige-200">
                    {recipes.map((r) => (
                      <li key={r._id}>
                        <button type="button" onClick={() => pick({ type: 'recipe', hit: r })} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-savora-beige-50">
                          <span className="text-sm font-medium text-savora-brown-800">{r.title}</span>
                          <span className="shrink-0 text-xs text-savora-brown-400">{r.caloriesPerServing !== undefined ? `${r.caloriesPerServing} kcal/serving` : ''}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {foods.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-savora-brown-400"><Apple className="h-3.5 w-3.5" /> Foods (per 100 g)</p>
                  <ul className="divide-y divide-savora-beige-100 rounded-xl border border-savora-beige-200">
                    {foods.map((f) => (
                      <li key={f.id}>
                        <button type="button" onClick={() => pick({ type: 'food', hit: f })} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-savora-beige-50">
                          <span className="text-sm font-medium text-savora-brown-800">{f.name}</span>
                          <span className="shrink-0 text-xs text-savora-brown-400">{Math.round(f.per100g.calories)} kcal - P {Math.round(f.per100g.protein)} C {Math.round(f.per100g.carbs)} F {Math.round(f.per100g.fat)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {!sel && debounced.trim().length >= 2 && !searching && foods.length === 0 && recipes.length === 0 && <p className="text-sm text-savora-brown-400">Nothing found. Try a simpler word, or add a custom entry.</p>}

          {sel && (
            <div className="space-y-4 rounded-xl bg-savora-beige-50 p-4">
              <p className="font-medium text-savora-brown-800">{sel.type === 'recipe' ? sel.hit.title : sel.hit.name}</p>
              <div className="grid grid-cols-2 gap-4">
                <Input label={sel.type === 'recipe' ? 'Servings eaten' : 'Amount (grams)'} type="number" min={sel.type === 'recipe' ? 0.25 : 1} step={sel.type === 'recipe' ? 0.25 : 5} value={amount} onChange={(e) => setAmount(e.target.value)} />
                <Select label="Meal" options={MEAL_OPTIONS} value={meal} onChange={(e) => setMeal(e.target.value as Meal)} />
              </div>
              {preview && <p className="text-xs text-savora-brown-500">= {Math.round(preview.calories)} kcal, {Math.round(preview.protein)} g protein, {Math.round(preview.carbs)} g carbs, {Math.round(preview.fat)} g fat</p>}
              {sel.type === 'recipe' && sel.hit.caloriesPerServing !== undefined && <p className="text-xs text-savora-brown-500">About {Math.round(sel.hit.caloriesPerServing * n(amount))} kcal. The exact numbers are calculated when you add it.</p>}
              <div className="flex gap-3">
                <Button onClick={submit} loading={busy} disabled={n(amount) <= 0}>Add</Button>
                <Button variant="ghost" onClick={() => setSel(null)}>Back</Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Input label="Name" value={custom.name} maxLength={100} onChange={(e) => setCustom({ ...custom, name: e.target.value })} placeholder="e.g. Restaurant biryani" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Input label="Calories (kcal)" type="number" min={0} value={custom.kcal} onChange={(e) => setCustom({ ...custom, kcal: e.target.value })} />
            <Input label="Protein (g)" type="number" min={0} value={custom.p} onChange={(e) => setCustom({ ...custom, p: e.target.value })} />
            <Input label="Carbs (g)" type="number" min={0} value={custom.c} onChange={(e) => setCustom({ ...custom, c: e.target.value })} />
            <Input label="Fat (g)" type="number" min={0} value={custom.f} onChange={(e) => setCustom({ ...custom, f: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input label="Servings eaten" type="number" min={0.25} step={0.25} value={custom.servings} onChange={(e) => setCustom({ ...custom, servings: e.target.value })} hint="Nutrients above are for ONE serving" />
            <Select label="Meal" options={MEAL_OPTIONS} value={meal} onChange={(e) => setMeal(e.target.value as Meal)} />
          </div>
          <Button onClick={submit} loading={busy} disabled={!customValid}>Add</Button>
        </div>
      )}
    </Modal>
  );
}
