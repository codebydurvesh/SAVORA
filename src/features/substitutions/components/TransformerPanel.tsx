'use client';

import { ClipboardCopy, PackageOpen, Save, Sparkles, WandSparkles } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError } from '@/lib/client/api';
import { postExplain, postSaveVariant, postTransform, type TransformBody } from '../client';
import { GOAL_LIST } from '../data/goals';
import { useSwapBasket } from '../hooks/useSwapStore';
import type { ExplainItem, GoalId, TransformResultDTO } from '../types';
import DeltaCards from './DeltaCards';
import SwapDiffRow from './SwapDiffRow';
import { Badge, Button, EngineBadge, Spinner, cx, useToast } from './ui';

const STATUS_STYLE = {
  complete: 'border-savora-green-200 bg-savora-green-50 text-savora-green-800',
  partial: 'border-amber-200 bg-amber-50 text-amber-800',
  unchanged: 'border-savora-beige-300 bg-savora-beige-100 text-savora-brown-600',
} as const;

function asText(result: TransformResultDTO): string {
  const goals = result.goals.length ? result.goals.join(', ') : 'custom swaps';
  return [`${result.recipe.title} (${goals})`, '', ...result.newIngredients.map((i) => `- ${i.quantity} ${i.name}`.trim())].join('\n');
}

/**
 * Recipe transformer: pick goals (vegan, gluten-free ... lower calorie), see the before/after diff with nutrition,
 * cost and allergen deltas, tweak individual swaps, and save the result as a new recipe variant.
 * Rules only: nothing here calls the LLM unless the user asks "Explain these swaps".
 */
export default function TransformerPanel({ recipe }: { recipe: { _id: string; title: string; servings?: number } }) {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const { basket, unpick, clear, count } = useSwapBasket(recipe._id);

  const [goals, setGoals] = useState<GoalId[]>([]);
  const [calorieTarget, setCalorieTarget] = useState(20);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [result, setResult] = useState<TransformResultDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [explain, setExplain] = useState<Record<number, ExplainItem>>({});
  const [explaining, setExplaining] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ _id: string; title: string; created: boolean } | null>(null);
  const requestId = useRef(0);

  const picks = useMemo(() => {
    const m = new Map<number, string>();
    Object.entries(basket).forEach(([i, e]) => m.set(Number(i), e.substituteId));
    Object.entries(overrides).forEach(([i, id]) => m.set(Number(i), id));
    return [...m.entries()].map(([index, substituteId]) => ({ index, substituteId })).sort((a, b) => a.index - b.index);
  }, [basket, overrides]);
  const picksKey = JSON.stringify(picks);

  const body = useCallback(
    (): TransformBody => ({ recipeId: recipe._id, goals, picks, calorieTargetPct: goals.includes('lower_calorie') ? calorieTarget : undefined, useProfile: true }),
    [recipe._id, goals, picks, calorieTarget]
  );

  // live preview: re-run whenever goals, picks or the calorie target change
  useEffect(() => {
    if (goals.length === 0 && picks.length === 0) {
      setResult(null);
      setError(null);
      return;
    }
    const id = ++requestId.current;
    const ctrl = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await postTransform(body(), ctrl.signal);
        if (id !== requestId.current) return;
        setResult(res);
        setError(null);
        setSaved(null);
        setExplain({});
      } catch (e) {
        if (id !== requestId.current || (e instanceof DOMException && e.name === 'AbortError')) return;
        setError(e instanceof Error ? e.message : 'Could not build the transformation');
        setResult(null);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goals, picksKey, calorieTarget, recipe._id]);

  const toggleGoal = (g: GoalId) => {
    setOverrides({});
    setGoals((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : cur.length >= 3 ? cur : [...cur, g]));
  };

  const onChoose = (index: number, id: string | null) =>
    setOverrides((cur) => {
      const next = { ...cur };
      if (id) next[index] = id;
      else delete next[index];
      return next;
    });

  async function save() {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(pathname || `/recipes/${recipe._id}`)}`);
      return;
    }
    setSaving(true);
    try {
      // save exactly what was previewed: every previewed swap is sent as a pick (the server still re-verifies each one),
      // so a pantry or vote change between preview and save cannot silently pick a different substitute
      const previewed = (result?.swaps ?? []).filter((s) => s.reason !== 'alternative').map((s) => ({ index: s.index, substituteId: s.substitute.id }));
      const res = await postSaveVariant({ ...body(), picks: previewed.length ? previewed : picks });
      setSaved({ ...res.recipe, created: res.created });
      toast.success(res.created ? 'Variant saved' : 'Already saved', res.recipe.title);
      if (res.created) clear();
    } catch (e) {
      const msg = e instanceof ApiClientError ? e.message : 'Could not save the variant';
      toast.error('Could not save', msg);
    } finally {
      setSaving(false);
    }
  }

  async function explainSwaps() {
    if (!result || result.swaps.length === 0) return;
    setExplaining(true);
    try {
      const subset = result.swaps.slice(0, 8);
      const res = await postExplain(subset.map((s) => ({ from: s.original.name.slice(0, 60), to: s.substitute.name.slice(0, 60) })));
      const map: Record<number, ExplainItem> = {};
      subset.forEach((s, i) => {
        if (res.items[i]) map[s.index] = res.items[i];
      });
      setExplain(map);
    } catch (e) {
      toast.error('Could not explain', e instanceof Error ? e.message : undefined);
    } finally {
      setExplaining(false);
    }
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(asText(result));
      toast.success('Copied the new ingredient list');
    } catch {
      toast.error('Could not copy to the clipboard');
    }
  }

  const canSave = result?.status === 'complete' && result.swaps.length > 0;

  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium text-savora-brown-600">Make this recipe...</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Transformation goals (choose up to 3)">
          {GOAL_LIST.map((g) => (
            <button
              key={g.id}
              type="button"
              title={g.blurb}
              aria-pressed={goals.includes(g.id)}
              onClick={() => toggleGoal(g.id)}
              className={cx(
                'rounded-full px-4 py-2 text-sm font-medium transition-colors',
                goals.includes(g.id) ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200'
              )}
            >
              {g.label}
            </button>
          ))}
        </div>
        {goals.includes('lower_calorie') && (
          <label className="mt-3 flex max-w-sm items-center gap-3 text-sm text-savora-brown-600">
            Target: {calorieTarget}% fewer calories
            <input
              type="range"
              min={5}
              max={40}
              step={5}
              value={calorieTarget}
              onChange={(e) => setCalorieTarget(Number(e.target.value))}
              className="flex-1 accent-savora-green-500"
              aria-label="Calorie reduction target in percent"
            />
          </label>
        )}
      </div>

      {count > 0 && (
        <div className="rounded-xl border border-savora-green-200 bg-savora-green-50 p-3 text-sm text-savora-green-800" aria-label="Swap basket">
          <div className="flex items-center justify-between gap-3">
            <p className="font-medium">Your picked swaps ({count})</p>
            <button type="button" className="text-xs underline-offset-2 hover:underline" onClick={() => { clear(); setOverrides({}); }}>
              Clear
            </button>
          </div>
          <ul className="mt-1 space-y-0.5">
            {Object.entries(basket).map(([i, e]) => (
              <li key={i} className="flex items-center justify-between gap-2">
                <span>
                  {e.originalName} <span aria-hidden>→</span> {e.substituteName}
                </span>
                <button type="button" aria-label={`Remove swap for ${e.originalName}`} className="text-xs text-savora-green-700 hover:underline" onClick={() => unpick(Number(i))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {goals.length === 0 && picks.length === 0 && (
        <div className="rounded-xl bg-savora-beige-100 p-4 text-sm text-savora-brown-500">
          <PackageOpen className="mb-1 h-5 w-5 text-savora-brown-300" aria-hidden />
          Choose a goal above, or tap the swap icon next to any ingredient and add a swap to your basket. You will see the before/after
          comparison here before anything is saved.
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-3 text-sm text-savora-brown-500" aria-live="polite">
          <Spinner size="sm" /> Working out the best swaps...
        </div>
      )}

      {error && !loading && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {result && !error && (
        <div className={cx('space-y-5 transition-opacity', loading && 'opacity-60')} aria-live="polite">
          <div className={cx('rounded-xl border p-3 text-sm', STATUS_STYLE[result.status])}>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="font-semibold">
                {result.status === 'complete' && `Done: ${result.swaps.length} swap${result.swaps.length === 1 ? '' : 's'}`}
                {result.status === 'partial' && `Partly converted: ${result.swaps.length} swap${result.swaps.length === 1 ? '' : 's'}, ${result.unresolved.length} need a manual change`}
                {result.status === 'unchanged' && 'Nothing to change'}
              </strong>
              <EngineBadge engine="rules" />
            </div>
            {result.notes.map((n) => (
              <p key={n} className="mt-1">
                {n}
              </p>
            ))}
          </div>

          <DeltaCards result={result} />

          {result.swaps.length > 0 && (
            <ul className="space-y-2" aria-label="Ingredient swaps">
              {result.swaps.map((s) => (
                <SwapDiffRow key={s.index} swap={s} explain={explain[s.index]} onChoose={onChoose} selectedId={overrides[s.index]} />
              ))}
            </ul>
          )}

          {result.unresolved.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <p className="mb-1 font-medium">Needs your attention</p>
              <ul className="list-disc space-y-1 pl-5">
                {result.unresolved.map((u) => (
                  <li key={u.index}>
                    <strong className="font-medium">{u.name}</strong>: {u.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(result.steps.rewritten > 0 || result.steps.added.length > 0) && (
            <p className="text-xs text-savora-brown-500">
              Saving will also update the method: {result.steps.rewritten} mention{result.steps.rewritten === 1 ? '' : 's'} rewritten
              {result.steps.added.length > 0 ? `, ${result.steps.added.length} preparation step${result.steps.added.length === 1 ? '' : 's'} added` : ''}.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={save} loading={saving} disabled={!canSave} leftIcon={<Save className="h-4 w-4" aria-hidden />}>
              Save as new recipe
            </Button>
            <Button variant="outline" onClick={copy} leftIcon={<ClipboardCopy className="h-4 w-4" aria-hidden />}>
              Copy ingredients
            </Button>
            {result.swaps.length > 0 && user && (
              <Button variant="ghost" onClick={explainSwaps} loading={explaining} leftIcon={<Sparkles className="h-4 w-4" aria-hidden />}>
                Why do these work?
              </Button>
            )}
            {!user && (
              <span className="text-xs text-savora-brown-400">
                <Link href={`/login?next=${encodeURIComponent(pathname || '/')}`} className="link">
                  Log in
                </Link>{' '}
                to save variants and get AI explanations
              </span>
            )}
          </div>
          {!canSave && result.status === 'partial' && <p className="text-xs text-savora-brown-400">Fix the items above before saving, or choose fewer goals.</p>}

          {saved && (
            <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-savora-green-200 bg-savora-green-50 p-3 text-sm text-savora-green-800">
              <WandSparkles className="h-4 w-4" aria-hidden />
              {saved.created ? 'Saved:' : 'You already saved this variant:'}
              <Link href={`/recipes/${saved._id}`} className="link font-medium">
                {saved.title}
              </Link>
              <Badge variant="green">variant</Badge>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
