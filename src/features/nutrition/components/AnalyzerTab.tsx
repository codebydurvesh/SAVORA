'use client';

import { Calculator, ChefHat, FileText, Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, EmptyState, Input, Spinner, Textarea } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import useDebounce from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';
import { nutritionApi } from '../client';
import type { NutritionAnalysis, RecipeHit, RecipeSummary } from '../types';
import AnalysisResult from './AnalysisResult';

type Mode = 'recipe' | 'text';
type Result = { analysis: NutritionAnalysis; recipe?: RecipeSummary; title: string };

const EXAMPLES: { label: string; servings: number; text: string }[] = [
  { label: 'Dal tadka', servings: 3, text: '1 cup toor dal\n3 cups water\n1 tbsp ghee\n1 tsp cumin seeds\n1 onion, chopped\n2 tomatoes\n4 cloves garlic\n1/2 tsp turmeric\nsalt to taste' },
  { label: 'Paneer wrap', servings: 2, text: '4 rotis\n150 g paneer\n1/2 cup bell peppers\n1 onion\n1 tbsp oil\n3 tbsp curd\n1 tsp garam masala\nsalt to taste' },
  { label: 'Masala oats', servings: 2, text: '1 cup rolled oats\n2 cups water\n1 tsp oil\n1 small onion\n1 tomato\n1/2 cup mixed vegetables\n1/2 tsp turmeric\n1 pinch salt' },
];

interface Props {
  initialRecipeId?: string;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong';
}

export default function AnalyzerTab({ initialRecipeId }: Props) {
  const { user } = useAuth();
  const [mode, setMode] = useState<Mode>(initialRecipeId ? 'recipe' : 'text');
  const [text, setText] = useState('');
  const [servings, setServings] = useState(2);
  const [query, setQuery] = useState('');
  const debounced = useDebounce(query, 300);
  const [hits, setHits] = useState<RecipeHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<{ id: string; title: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const runRecipe = useCallback(async (id: string, title?: string) => {
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await nutritionApi.recipe(id);
      if (my !== seq.current) return;
      setPicked({ id, title: res.recipe.title });
      setResult({ analysis: res, recipe: res.recipe, title: title ?? res.recipe.title });
    } catch (e) {
      if (my === seq.current) setError(errMsg(e));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  // ?recipe=<id> deep link
  useEffect(() => {
    if (initialRecipeId) void runRecipe(initialRecipeId);
  }, [initialRecipeId, runRecipe]);

  // recipe search
  useEffect(() => {
    if (mode !== 'recipe' || debounced.trim().length < 2) {
      setHits([]);
      return;
    }
    const ctl = new AbortController();
    setSearching(true);
    nutritionApi
      .search(debounced.trim(), ctl.signal)
      .then((r) => setHits(r.recipes))
      .catch(() => setHits([]))
      .finally(() => setSearching(false));
    return () => ctl.abort();
  }, [debounced, mode]);

  const analyzeText = async () => {
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const analysis = await nutritionApi.analyze(text, servings);
      if (my !== seq.current) return;
      setResult({ analysis, title: 'Analysed meal' });
    } catch (e) {
      if (my === seq.current) setError(errMsg(e));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  };

  const estimateAi = async () => {
    if (!result) return;
    setAiBusy(true);
    setError(null);
    try {
      const res = result.recipe
        ? await nutritionApi.enhance({ source: 'recipe', recipeId: result.recipe._id })
        : await nutritionApi.enhance({ source: 'text', text, servings });
      setResult({ ...result, analysis: res });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setAiBusy(false);
    }
  };

  const switchMode = (m: Mode) => {
    seq.current++;
    setMode(m);
    setResult(null);
    setError(null);
    setLoading(false);
  };

  const ModeButton = ({ id, icon, label }: { id: Mode; icon: React.ReactNode; label: string }) => (
    <button
      type="button"
      onClick={() => switchMode(id)}
      aria-pressed={mode === id}
      className={cn('flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors', mode === id ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="space-y-6">
      <Card>
        <div className="mb-5 flex flex-wrap gap-2">
          <ModeButton id="text" icon={<FileText className="h-4 w-4" />} label="Paste ingredients" />
          <ModeButton id="recipe" icon={<ChefHat className="h-4 w-4" />} label="From a recipe" />
        </div>

        {mode === 'text' ? (
          <div className="space-y-4">
            <Textarea
              label="Ingredients (one per line, or comma separated)"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'2 cups basmati rice\n1 can (400 g) chickpeas\n1 tbsp olive oil\nsalt to taste'}
              maxLength={4000}
              rows={7}
            />
            <div className="flex flex-wrap items-end gap-4">
              <div className="w-32">
                <Input label="Recipe makes (servings)" type="number" min={1} max={50} value={servings} onChange={(e) => setServings(Math.min(50, Math.max(1, Number(e.target.value) || 1)))} />
              </div>
              <Button onClick={analyzeText} loading={loading} disabled={text.trim().length < 2} leftIcon={<Calculator className="h-4 w-4" />}>
                Analyze
              </Button>
              <div className="flex flex-wrap items-center gap-2 text-sm text-savora-brown-400">
                Try:
                {EXAMPLES.map((ex) => (
                  <button key={ex.label} type="button" className="rounded-full bg-savora-beige-100 px-3 py-1 text-xs font-medium text-savora-brown-600 hover:bg-savora-beige-200" onClick={() => { setText(ex.text); setServings(ex.servings); }}>
                    {ex.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Input label="Search SAVORA recipes" icon={<Search className="h-4 w-4" />} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. pancakes, paneer, dal..." />
            {picked && !query && <p className="text-sm text-savora-brown-500">Analysing <strong>{picked.title}</strong></p>}
            {searching && <Spinner size="sm" className="justify-start" />}
            {hits.length > 0 && (
              <ul className="divide-y divide-savora-beige-100 overflow-hidden rounded-xl border border-savora-beige-200">
                {hits.map((h) => (
                  <li key={h._id}>
                    <button type="button" onClick={() => { setQuery(''); setHits([]); void runRecipe(h._id); }} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-savora-beige-50">
                      <span className="font-medium text-savora-brown-800">{h.title}</span>
                      <span className="shrink-0 text-xs text-savora-brown-400">{h.category}{h.caloriesPerServing !== undefined ? ` - ${h.caloriesPerServing} kcal/serving` : ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {debounced.trim().length >= 2 && !searching && hits.length === 0 && <p className="text-sm text-savora-brown-400">No recipes match &ldquo;{debounced}&rdquo;.</p>}
          </div>
        )}
      </Card>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <span>{error}</span>
          <Button size="sm" variant="danger" onClick={() => (mode === 'text' ? analyzeText() : picked && runRecipe(picked.id))}>
            Retry
          </Button>
        </div>
      )}

      {loading && !result && <Spinner size="lg" className="py-12" label="Analysing" />}

      {result ? (
        <AnalysisResult
          key={`${result.recipe?._id ?? 'text'}-${result.analysis.total.calories}-${result.analysis.meta.engine}`}
          analysis={result.analysis}
          title={result.title}
          recipeId={result.recipe?._id}
          onEstimateAi={estimateAi}
          aiBusy={aiBusy}
          aiDisabledReason={user ? null : 'Log in to use AI estimates'}
        />
      ) : (
        !loading && !error && (
          <Card>
            <EmptyState
              icon={Calculator}
              title="See what is really in your meal"
              description="Paste any ingredient list or pick a recipe to get calories, macros, a Nutrition Facts label and a Nutri-Score."
            />
          </Card>
        )
      )}
    </div>
  );
}
