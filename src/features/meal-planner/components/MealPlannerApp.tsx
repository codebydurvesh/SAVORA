'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CalendarDays, ChevronDown, Info, RefreshCw, SlidersHorizontal, Utensils } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSWRConfig } from 'swr';
import { Button, EmptyState, PageHeader, Spinner, useToast } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { planApi, type MealEditInput } from '../client';
import { LIST_KEY, planKey, todayIndexOf, usePlan, usePlanList } from '../hooks/useMealPlanner';
import { PLANNER_DIETS, type Slot } from '../lib/config';
import { inr, localDateString } from '../lib/format';
import { defaultForm, formFromPlan, toGenerateInput, type PlannerForm } from '../lib/form';
import type { Feasibility, GenerateMeta, GenerateResult, PlanView } from '../types';
import BudgetGauge from './BudgetGauge';
import PlanToolbar from './PlanToolbar';
import SettingsPanel from './SettingsPanel';
import SwapDialog from './SwapDialog';
import WeekGrid from './WeekGrid';

const AnalyticsTabs = dynamic(() => import('./AnalyticsTabs'), {
  ssr: false,
  loading: () => (
    <div className="card">
      <Spinner className="py-12" label="Loading charts" />
    </div>
  ),
});

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiClientError || err instanceof Error ? err.message || fallback : fallback);

export default function MealPlannerApp() {
  const { user, ready } = useRequireAuth();
  const toast = useToast();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const list = usePlanList(ready);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const plan = usePlan(selectedId);
  const view = plan.data ?? null;

  const [form, setForm] = useState<PlannerForm | null>(null);
  const [lastRun, setLastRun] = useState<{ feasibility: Feasibility | null; meta: GenerateMeta | null }>({ feasibility: null, meta: null });
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [swap, setSwap] = useState<{ dayIndex: number; slot: Slot } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const localToday = useMemo(() => localDateString(), []);

  const profile = user?.profile;
  const f = form ?? defaultForm(profile, localToday);
  const patchForm = useCallback((p: Partial<PlannerForm>) => setForm((cur) => ({ ...(cur ?? defaultForm(profile, localToday)), ...p })), [profile, localToday]);

  // pick the active plan (or the newest) once the list arrives
  useEffect(() => {
    if (!selectedId && list.data && list.data.length) setSelectedId((list.data.find((p) => p.status === 'active') ?? list.data[0])._id);
  }, [list.data, selectedId]);

  // load a plan's settings into the form when a different plan is shown
  const viewId = view?._id;
  useEffect(() => {
    if (view) setForm(formFromPlan(view, profile));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the shown plan changes, not on every revalidation
  }, [viewId]);

  const applyView = useCallback(
    async (next: PlanView) => {
      if (!next._id) return;
      await mutate(planKey(next._id), next, false);
      await mutate(LIST_KEY);
    },
    [mutate]
  );

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, fail: string): Promise<T | null> => {
      setBusy(true);
      try {
        return await fn();
      } catch (err) {
        toast.error(fail, errorMessage(err, 'Please try again.'));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [toast]
  );

  const afterGenerate = useCallback(
    async (res: GenerateResult) => {
      setLastRun({ feasibility: res.feasibility, meta: res.meta });
      if (res._id) {
        setSelectedId(res._id);
        await applyView(res);
      }
      if (res.meta.fallbackReason) toast.toast({ title: 'AI planner unavailable - used Smart rules', description: res.meta.fallbackReason, variant: 'info' });
      else toast.success(res.meta.engine === 'ai' ? `AI plan ready: ${res.meta.themeTitle ?? 'themed week'}` : 'Your plan is ready');
    },
    [applyView, toast]
  );

  const generate = () =>
    run(async () => {
      await afterGenerate(await planApi.generate(toGenerateInput(f, profile)));
    }, 'Could not build the plan');

  const reoptimize = (scope: 'unlocked' | 'day' | 'meal' = 'unlocked', at?: { dayIndex: number; slot?: Slot }, reroll = false) =>
    view?._id
      ? run(async () => {
          const input = toGenerateInput(f, profile);
          const res = await planApi.reoptimize(view._id as string, {
            scope,
            ...(at ?? {}),
            dietType: input.dietType,
            budget: input.budget,
            targets: input.targets,
            settings: { householdSize: input.householdSize, priority: input.priority, usePantry: input.usePantry, mode: input.mode, theme: input.theme, constraints: input.constraints, slots: input.slots, ...(input.fastDays ? { fastDays: input.fastDays } : {}) },
            ...(reroll ? { seedNonce: (view.optimizer?.seedNonce ?? 0) + 1 } : {}),
          });
          await afterGenerate(res);
        }, 'Could not re-optimise')
      : Promise.resolve(null);

  const edit = (body: MealEditInput, ok?: string) =>
    view?._id
      ? run(async () => {
          await applyView(await planApi.editMeal(view._id as string, body));
          if (ok) toast.success(ok);
        }, 'Could not update the meal')
      : Promise.resolve(null);

  const mealAt = (d: number, s: Slot) => view?.days.find((x) => x.dayIndex === d)?.meals.find((m) => m.slot === s);
  const lockedCount = view ? view.days.reduce((n, d) => n + d.meals.filter((m) => m.locked && m.recipe).length, 0) : 0;
  const todayIdx = view ? todayIndexOf(view.weekStart, localToday) : -1;

  const patchPlan = (body: Parameters<typeof planApi.patch>[1], ok: string) =>
    view?._id &&
    run(async () => {
      await applyView(await planApi.patch(view._id as string, body));
      toast.success(ok);
    }, 'Could not update the plan');

  const deletePlan = () =>
    view?._id &&
    window.confirm(`Delete "${view.name}"? This cannot be undone.`) &&
    run(async () => {
      await planApi.remove(view._id as string);
      setSelectedId(null);
      await mutate(planKey(view._id as string), undefined, false);
      await mutate(LIST_KEY);
      toast.success('Plan deleted');
    }, 'Could not delete the plan');

  const rename = () => {
    const name = view?._id ? window.prompt('Rename plan', view.name)?.trim() : null;
    if (name) void patchPlan({ name: name.slice(0, 80) }, 'Plan renamed');
  };

  const exportList = async () => {
    if (!view?._id) return;
    setExporting(true);
    try {
      const created = await planApi.exportToShoppingList(view._id, view.name);
      toast.success('Shopping list created');
      router.push(created?._id ? `/shopping-list?list=${created._id}` : '/shopping-list');
    } catch (err) {
      toast.error('Could not create the shopping list', errorMessage(err, 'Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  // ---------------------------------------------------------------- states
  if (!ready) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16">
        <Spinner size="lg" label="Loading your meal planner" />
      </div>
    );
  }

  const plans = list.data ?? [];
  const noPlans = !list.isLoading && !list.error && plans.length === 0;
  const feas = lastRun.feasibility;
  const overBudget = view?.analysis.flags.find((x) => x.type === 'budget');

  const settingsPanel = (
    <SettingsPanel form={f} onChange={patchForm} onGenerate={generate} onReoptimize={() => reoptimize('unlocked')} busy={busy} hasPlan={Boolean(view?._id)} lockedCount={lockedCount} feasibility={feas} />
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title="Meal Planner" description="Plan your week from a budget: a real optimiser balances nutrition, cost, variety and your pantry." />

      {list.error && (
        <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <span>Could not load your plans: {errorMessage(list.error, 'network error')}</span>
          <Button size="sm" variant="outline" onClick={() => list.mutate()} leftIcon={<RefreshCw className="h-4 w-4" />}>Retry</Button>
        </div>
      )}

      {(plans.length > 0 || view) && (
        <PlanToolbar
          plans={plans}
          plan={view}
          busy={busy}
          exporting={exporting}
          onSelect={setSelectedId}
          onActivate={() => patchPlan({ status: 'active' }, 'This is now your active plan')}
          onArchive={() => patchPlan({ status: 'archived' }, 'Plan archived')}
          onDelete={deletePlan}
          onRename={rename}
          onExport={exportList}
        />
      )}

      <button type="button" className="mb-4 flex w-full items-center justify-between rounded-xl bg-white px-4 py-3 text-sm font-medium text-savora-brown-700 shadow-soft lg:hidden" aria-expanded={showSettings} onClick={() => setShowSettings((s) => !s)}>
        <span className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4" aria-hidden /> Plan settings</span>
        <ChevronDown className={cn('h-4 w-4 transition-transform', showSettings && 'rotate-180')} aria-hidden />
      </button>

      <div className="flex flex-col gap-8 lg:flex-row">
        <div className="min-w-0 flex-1 space-y-6">
          {busy && (
            <div className="card flex items-center gap-4 border border-savora-green-200 bg-savora-green-50" role="status" aria-live="polite" data-testid="progress">
              <Spinner size="md" />
              <div>
                <p className="font-medium text-savora-green-800">Building your week...</p>
                <p className="text-sm text-savora-green-700">Greedy construction, then simulated annealing, then a polish pass.</p>
              </div>
            </div>
          )}

          {(list.isLoading || (selectedId && plan.isLoading && !view)) && (
            <div className="card space-y-4" aria-busy="true" aria-label="Loading plan">
              <div className="skeleton h-28" />
              <div className="skeleton h-64" />
            </div>
          )}

          {plan.error && !view && (
            <div role="alert" className="card text-center">
              <p className="mb-3 text-red-700">Could not load this plan: {errorMessage(plan.error, 'network error')}</p>
              <Button variant="outline" onClick={() => plan.mutate()}>Try again</Button>
            </div>
          )}

          {noPlans && !busy && (
            <div className="card" data-testid="empty-state">
              <EmptyState
                icon={CalendarDays}
                title="Build your first weekly plan"
                description="Pick a diet and a weekly budget and the optimiser will balance nutrition, cost and variety for your household. You can lock meals you like and re-optimise the rest."
                action={
                  <div className="space-y-4">
                    <div className="flex flex-wrap justify-center gap-2">
                      {PLANNER_DIETS.map((d) => (
                        <button key={d.id} type="button" onClick={() => patchForm({ dietType: d.id })} className={cn('rounded-full px-4 py-2 text-sm font-medium transition-colors', f.dietType === d.id ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}>
                          {d.name}
                        </button>
                      ))}
                    </div>
                    <Button onClick={generate} loading={busy} leftIcon={<Utensils className="h-4 w-4" />}>Generate my plan ({inr(f.budget)} / week)</Button>
                  </div>
                }
              />
            </div>
          )}

          {lastRun.meta?.fallbackReason && (
            <div className="flex gap-2 rounded-xl bg-violet-50 p-3 text-sm text-violet-800" role="status">
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              AI planner unavailable ({lastRun.meta.fallbackReason}) - this plan was built by the Smart rules optimiser instead.
            </div>
          )}
          {feas && feas.warnings.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <ul>{feas.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}

          {view && (
            <>
              {overBudget && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                  <span>
                    {feas && feas.status === 'over_budget'
                      ? `The cheapest plan for this diet is about ${inr(feas.achievableMin)}. Raise the budget, pick the Savings priority or relax a filter.`
                      : overBudget.message}
                  </span>
                  {feas && f.budget < feas.recommendedBudget && (
                    <Button size="sm" variant="outline" onClick={() => patchForm({ budget: feas.recommendedBudget })}>Use {inr(feas.recommendedBudget)}</Button>
                  )}
                </div>
              )}

              <div className="card grid items-center gap-6 md:grid-cols-[260px_1fr]">
                <BudgetGauge net={view.analysis.weekly.netCost} gross={view.analysis.weekly.grossCost} budget={view.budget.weekly} savings={view.analysis.weekly.pantrySavings} />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-2 lg:grid-cols-4">
                  {[
                    { l: 'kcal / day', v: Math.round(view.analysis.weekly.avgNutrition.calories), h: `target ${view.targets.calories}` },
                    { l: 'protein / day', v: `${Math.round(view.analysis.weekly.avgNutrition.protein)} g`, h: `${view.analysis.weekly.targetPct.protein}% of target` },
                    { l: 'variety', v: view.analysis.variety.score, h: `${view.analysis.variety.distinctRecipes} recipes` },
                    { l: 'pantry saved', v: inr(view.analysis.weekly.pantrySavings), h: 'items you already own' },
                  ].map((k) => (
                    <div key={k.l} className="rounded-xl bg-savora-beige-50 p-3">
                      <p className="text-xl font-bold text-savora-brown-800">{k.v}</p>
                      <p className="text-xs text-savora-brown-600">{k.l}</p>
                      <p className="text-[11px] text-savora-brown-400">{k.h}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card">
                <WeekGrid
                  plan={view}
                  todayIndex={todayIdx}
                  actions={{
                    busy,
                    onSwap: (dayIndex, slot) => setSwap({ dayIndex, slot }),
                    onToggleLock: (dayIndex, slot, locked) => void edit({ action: locked ? 'unlock' : 'lock', dayIndex, slot }),
                    onRegenerate: (dayIndex, slot) => void reoptimize('meal', { dayIndex, slot }),
                    onRemove: (dayIndex, slot) => void edit({ action: 'clear', dayIndex, slot }),
                  }}
                />
              </div>

              <AnalyticsTabs plan={view} busy={busy} onReroll={() => void reoptimize('unlocked', undefined, true)} />
            </>
          )}
        </div>

        <aside className={cn('lg:block lg:w-80 lg:shrink-0', showSettings || noPlans ? 'block' : 'hidden')}>
          <div className="lg:sticky lg:top-24">{settingsPanel}</div>
        </aside>
      </div>

      {view?._id && (
        <SwapDialog
          planId={view._id}
          target={swap}
          current={swap ? mealAt(swap.dayIndex, swap.slot) : undefined}
          busy={busy}
          onClose={() => setSwap(null)}
          onPick={(recipeId, portion) =>
            swap &&
            void edit({ action: 'set', dayIndex: swap.dayIndex, slot: swap.slot, recipeId, portion }, 'Meal swapped').then(() => setSwap(null))
          }
          onPortion={(portion) => swap && void edit({ action: 'portion', dayIndex: swap.dayIndex, slot: swap.slot, portion })}
          onRemove={() => swap && void edit({ action: 'clear', dayIndex: swap.dayIndex, slot: swap.slot }).then(() => setSwap(null))}
        />
      )}
    </div>
  );
}
