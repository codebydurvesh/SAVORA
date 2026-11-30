'use client';

import { ChefHat, Clock, Flame, Plus, Refrigerator, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { AiBadge, Badge, Button, Card, EmptyState, Input, Select, SmartImage, Textarea, useToast } from '@/components/ui';
import { ApiClientError, apiFetch } from '@/lib/client/api';
import { postChef } from '../client';
import type { ChefResponse } from '../types';
import RecCard from './RecCard';

const CUISINES = ['Indian', 'Italian', 'Mexican', 'Thai', 'Mediterranean', 'Asian', 'American', 'Middle Eastern'];
const DIETS = ['vegetarian', 'vegan', 'eggetarian', 'pescatarian', 'keto', 'paleo', 'gluten_free', 'dairy_free', 'jain', 'low_carb', 'high_protein'];
const NAME_RE = /^[\p{L}\p{N} .,'&()/-]{2,40}$/u;
const STAGES = ['Reading your ingredients…', 'Choosing flavours…', 'Balancing the recipe…', 'Checking it against your dietary profile…', 'Plating up…'];

/** AI Chef form: ingredients (+ optional pantry), time, cuisine, diet -> a brand-new saved recipe. */
export default function AiChefPanel({ initialIngredients = [] }: { initialIngredients?: string[] }) {
  const toast = useToast();
  const [ingredients, setIngredients] = useState<string[]>(() =>
    [...new Set(initialIngredients.map((i) => i.trim()).filter((i) => NAME_RE.test(i)))].slice(0, 15)
  );
  const [draft, setDraft] = useState('');
  const [usePantry, setUsePantry] = useState(false);
  const [maxMinutes, setMaxMinutes] = useState(45);
  const [servings, setServings] = useState(2);
  const [cuisine, setCuisine] = useState('');
  const [diet, setDiet] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState(0);
  const [result, setResult] = useState<ChefResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingPantry, setLoadingPantry] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const t = window.setInterval(() => setStage((s) => Math.min(STAGES.length - 1, s + 1)), 4500);
    return () => window.clearInterval(t);
  }, [loading]);

  const addIngredient = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (!NAME_RE.test(name)) {
      toast.error('Unsupported ingredient name', 'Use letters, numbers and simple punctuation (2-40 characters).');
      return;
    }
    if (ingredients.length >= 15) {
      toast.error('That is plenty', 'The chef works with up to 15 ingredients.');
      return;
    }
    setIngredients((prev) => (prev.some((p) => p.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name]));
    setDraft('');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addIngredient(draft);
    } else if (e.key === 'Backspace' && !draft && ingredients.length) {
      setIngredients((prev) => prev.slice(0, -1));
    }
  };

  const loadPantry = async () => {
    setLoadingPantry(true);
    try {
      const data = await apiFetch<{ name: string }[] | { items: { name: string }[] }>('/pantry', { query: { status: 'active' } });
      const list = Array.isArray(data) ? data : (data?.items ?? []);
      const names = list.map((i) => i.name).filter((n) => NAME_RE.test(n));
      if (names.length === 0) {
        toast.error('Your pantry is empty', 'Add items on the Pantry page first.');
      } else {
        setIngredients((prev) => [...new Set([...prev, ...names])].slice(0, 15));
        toast.success('Pantry added', `${Math.min(names.length, 15)} items added to the list.`);
      }
    } catch {
      toast.error('Could not load your pantry', 'You can still type the ingredients by hand.');
    } finally {
      setLoadingPantry(false);
    }
  };

  const create = async () => {
    const pending = draft.trim();
    const list = pending && NAME_RE.test(pending) ? [...new Set([...ingredients, pending])] : ingredients;
    if (list.length === 0) return;
    setDraft('');
    setIngredients(list);
    setLoading(true);
    setStage(0);
    setError(null);
    setResult(null);
    try {
      const res = await postChef({
        ingredients: list,
        usePantry,
        maxMinutes,
        servings,
        ...(cuisine ? { cuisine } : {}),
        ...(diet ? { diet: diet as never } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The chef is unavailable right now. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const recipe = result?.recipe;

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-2">
        <h2 className="mb-1 flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <ChefHat className="h-5 w-5 text-savora-green-600" aria-hidden /> What is in your kitchen?
        </h2>
        <p className="mb-4 text-sm text-savora-brown-500">Add what you have. The chef writes a new recipe and keeps it safe for your diet.</p>

        <label htmlFor="chef-draft" className="label">
          Ingredients
        </label>
        <div className="mb-2 flex flex-wrap gap-2 rounded-xl border border-savora-beige-300 bg-white p-2 focus-within:ring-2 focus-within:ring-savora-green-400">
          {ingredients.map((i) => (
            <span key={i} className="inline-flex items-center gap-1 rounded-full bg-savora-green-50 py-1 pl-3 pr-1.5 text-sm text-savora-green-700">
              {i}
              <button type="button" onClick={() => setIngredients((p) => p.filter((x) => x !== i))} aria-label={`Remove ${i}`} className="rounded-full p-0.5 hover:bg-savora-green-100">
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
          <input
            id="chef-draft"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onBlur={() => draft.trim() && addIngredient(draft)}
            placeholder={ingredients.length ? 'Add another…' : 'e.g. spinach, paneer, rice'}
            className="min-w-[8rem] flex-1 bg-transparent px-2 py-1 text-savora-brown-800 outline-none placeholder:text-savora-brown-400"
          />
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" onClick={() => addIngredient(draft)} disabled={!draft.trim()} leftIcon={<Plus className="h-4 w-4" aria-hidden />}>
            Add
          </Button>
          <Button size="sm" variant="outline" onClick={loadPantry} loading={loadingPantry} leftIcon={<Refrigerator className="h-4 w-4" aria-hidden />}>
            Add from my pantry
          </Button>
          <label className="flex items-center gap-2 text-sm text-savora-brown-600">
            <input type="checkbox" checked={usePantry} onChange={(e) => setUsePantry(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
            Also use expiring pantry items
          </label>
        </div>

        <label htmlFor="chef-time" className="label">
          Time limit: {maxMinutes} min
        </label>
        <input
          id="chef-time"
          type="range"
          min={15}
          max={120}
          step={5}
          value={maxMinutes}
          onChange={(e) => setMaxMinutes(Number(e.target.value))}
          className="mb-4 w-full accent-savora-green-500"
        />

        <div className="mb-4 grid grid-cols-2 gap-3">
          <Select label="Cuisine" value={cuisine} onChange={(e) => setCuisine(e.target.value)} placeholder="Any cuisine" options={CUISINES} />
          <Select
            label="Diet"
            value={diet}
            onChange={(e) => setDiet(e.target.value)}
            placeholder="My dietary profile"
            options={DIETS.map((d) => ({ value: d, label: d.replace('_', '-') }))}
          />
        </div>
        <div className="mb-4">
          <Input
            label="Servings"
            type="number"
            min={1}
            max={8}
            value={servings}
            onChange={(e) => setServings(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
            icon={<Users className="h-4 w-4" aria-hidden />}
          />
        </div>
        <Textarea label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} rows={2} placeholder="e.g. mild spice, one-pot, kid friendly" />

        <Button className="mt-5 w-full" onClick={create} loading={loading} disabled={ingredients.length === 0 && !draft.trim()} leftIcon={<ChefHat className="h-4 w-4" aria-hidden />}>
          Create recipe
        </Button>
        <p className="mt-2 text-center text-xs text-savora-brown-400">Your allergens, diet and dislikes are always applied.</p>
      </Card>

      <div className="lg:col-span-3" aria-live="polite">
        {loading ? (
          <Card aria-busy="true" className="animate-pulse">
            <div className="mb-4 h-48 rounded-xl bg-savora-beige-100" />
            <p className="mb-4 flex items-center gap-2 font-medium text-savora-brown-600">
              <ChefHat className="h-5 w-5 animate-bounce text-savora-green-600" aria-hidden /> {STAGES[stage]}
            </p>
            <div className="space-y-3">
              <div className="h-4 w-3/4 rounded bg-savora-beige-100" />
              <div className="h-4 w-1/2 rounded bg-savora-beige-100" />
              <div className="h-4 w-2/3 rounded bg-savora-beige-100" />
            </div>
            <p className="mt-4 text-xs text-savora-brown-400">This usually takes 10-20 seconds.</p>
          </Card>
        ) : error ? (
          <EmptyState
            icon={ChefHat}
            title="The chef could not cook that"
            description={error}
            action={<Button onClick={create} disabled={ingredients.length === 0}>Try again</Button>}
          />
        ) : recipe ? (
          <Card flush className="overflow-hidden">
            <SmartImage src={recipe.image.url} alt={recipe.title} className="h-56 w-full object-cover" />
            <div className="p-6">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <AiBadge />
                <Badge variant="beige">{recipe.category}</Badge>
                {recipe.cuisine && <Badge variant="beige">{recipe.cuisine}</Badge>}
                {recipe.dietTags.includes('vegetarian') && <Badge variant="green">Vegetarian</Badge>}
              </div>
              <h2 className="font-serif text-2xl font-bold text-savora-brown-800">{recipe.title}</h2>
              <p className="mt-2 text-savora-brown-600">{recipe.description}</p>
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-savora-brown-500">
                <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4" aria-hidden /> {recipe.totalTime} min</span>
                <span className="inline-flex items-center gap-1"><Users className="h-4 w-4" aria-hidden /> {recipe.servings} servings</span>
                {recipe.calories ? <span className="inline-flex items-center gap-1"><Flame className="h-4 w-4" aria-hidden /> {Math.round(recipe.calories)} kcal{recipe.protein ? ` · ${Math.round(recipe.protein)} g protein` : ''}</span> : null}
              </p>
              {result.warnings.map((w) => (
                <p key={w} className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{w}</p>
              ))}
              <div className="mt-5 grid gap-6 sm:grid-cols-2">
                <div>
                  <h3 className="mb-2 font-serif text-lg font-semibold text-savora-brown-800">Ingredients</h3>
                  <ul className="space-y-1 text-sm text-savora-brown-600">
                    {recipe.ingredients.map((i) => (
                      <li key={i.name}>
                        <span className="font-medium">{i.quantity}</span> {i.name}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-2 font-serif text-lg font-semibold text-savora-brown-800">Method</h3>
                  <ol className="space-y-2 text-sm text-savora-brown-600">
                    {recipe.steps.map((s) => (
                      <li key={s.stepNumber} className="flex gap-2">
                        <span className="font-semibold text-savora-green-600">{s.stepNumber}.</span>
                        {s.instruction}
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
              {recipe.tip && <p className="mt-4 text-sm italic text-savora-brown-500">Tip: {recipe.tip}</p>}
              <p className="mt-4 text-xs text-savora-brown-400">AI-generated recipe. Always check ingredient labels if you have allergies.</p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Button href={`/recipes/${recipe._id}`}>Open recipe</Button>
                <Button variant="secondary" onClick={() => setResult(null)}>Make another</Button>
              </div>
            </div>
          </Card>
        ) : result && result.suggestions ? (
          <div>
            <p className="mb-4 rounded-xl bg-savora-beige-100 px-4 py-3 text-sm text-savora-brown-600">
              {result.meta.reason === 'timeout' ? 'The chef is taking too long' : 'The chef is resting'} - here are close matches from our kitchen instead, ranked by how much of your list they use.
            </p>
            {result.suggestions.length === 0 ? (
              <EmptyState icon={ChefHat} title="No close matches yet" description="Try adding more ingredients, or browse all recipes." action={<Link href="/recipes" className="btn-primary inline-block">Browse recipes</Link>} />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {result.suggestions.map((item) => (
                  <RecCard key={item.recipe._id} item={item} source="chef" compact />
                ))}
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            icon={ChefHat}
            title="Your recipe appears here"
            description="Add a few ingredients, set a time limit and let the chef invent something new. The result is saved to your recipes."
          />
        )}
      </div>
    </div>
  );
}
