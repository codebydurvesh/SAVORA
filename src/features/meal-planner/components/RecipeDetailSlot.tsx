'use client';

import Link from 'next/link';
import { AlertTriangle, CalendarPlus, Lock } from 'lucide-react';
import { useState } from 'react';
import { useSWRConfig } from 'swr';
import { Button, Card, Spinner, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import type { RecipeDTO } from '@/types/recipe';
import { planApi } from '../client';
import { LIST_KEY, planKey, usePlan, usePlanList } from '../hooks/useMealPlanner';
import { DAY_SHORT, SLOT_LABEL, SLOT_ORDER, mondayOf, type Slot } from '../lib/config';
import { inr, localDateString } from '../lib/format';

const NEW_PLAN = '__new__';

const slotFor = (category: string): Slot => (category === 'Breakfast' ? 'breakfast' : category === 'Lunch' ? 'lunch' : category === 'Dinner' ? 'dinner' : 'snack');

function Picker({ recipe }: { recipe: RecipeDTO }) {
  const { user } = useAuth();
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const list = usePlanList(true);
  const plans = list.data ?? [];
  const [choice, setChoice] = useState<string | null>(null);
  const planId = choice ?? (plans.find((p) => p.status === 'active') ?? plans[0])?._id ?? NEW_PLAN;
  const existing = usePlan(planId === NEW_PLAN ? null : planId);
  const view = existing.data ?? null;
  const household = view?.settings?.householdSize ?? user?.profile.householdSize ?? 1;

  const [day, setDay] = useState(0);
  const [slot, setSlot] = useState<Slot>(slotFor(recipe.category));
  const [servings, setServings] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  const portions = servings ?? household;
  const occupant = view?.days.find((d) => d.dayIndex === day)?.meals.find((m) => m.slot === slot);
  const locked = Boolean(occupant?.locked);
  const unitCost = recipe.estimatedCost?.perServing ?? 0;
  const delta = unitCost * portions - (occupant?.recipe ? occupant.estimatedCost : 0);
  const projected = (view?.totals.cost ?? 0) + delta;
  const mine = new Set(user?.profile.allergens ?? []);
  const conflicts = (recipe.allergens ?? []).filter((a) => mine.has(a));

  const add = async () => {
    setBusy(true);
    try {
      let id = planId;
      if (id === NEW_PLAN) {
        const created = await planApi.create({
          weekStart: mondayOf(localDateString()),
          dietType: 'Balanced',
          budget: user?.profile.weeklyBudget ?? 3000,
          householdSize: household,
        });
        id = created._id as string;
        setChoice(id);
      }
      const next = await planApi.addMeal(id, { dayIndex: day, slot, recipeId: recipe._id, servings: portions });
      await mutate(planKey(id), next, false);
      await mutate(LIST_KEY);
      setAdded(`${DAY_SHORT[day]} ${SLOT_LABEL[slot].toLowerCase()}`);
      toast.success('Added to your meal plan', `${recipe.title} - ${DAY_SHORT[day]} ${SLOT_LABEL[slot].toLowerCase()}`);
    } catch (err) {
      toast.error('Could not add to the plan', err instanceof ApiClientError ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-testid="meal-planner-slot">
      <h3 className="mb-1 flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
        <CalendarPlus className="h-5 w-5 text-savora-green-600" aria-hidden /> Add to meal plan
      </h3>
      <p className="mb-4 text-sm text-savora-brown-500">Pick a plan, a day and a meal. Costs and nutrition are worked out for you.</p>

      {list.isLoading ? (
        <Spinner size="sm" className="py-4" />
      ) : list.error ? (
        <p role="alert" className="text-sm text-red-600">Could not load your plans. <button type="button" className="underline" onClick={() => list.mutate()}>Retry</button></p>
      ) : (
        <div className="space-y-4">
          <div>
            <label htmlFor="mp-slot-plan" className="label">Plan</label>
            <select id="mp-slot-plan" value={planId} onChange={(e) => setChoice(e.target.value)} className="input !py-2.5">
              {plans.map((p) => (
                <option key={p._id} value={p._id}>{p.status === 'active' ? '* ' : ''}{p.name}</option>
              ))}
              <option value={NEW_PLAN}>+ New plan for this week</option>
            </select>
          </div>
          <div>
            <span className="label">Day</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Day of the week">
              {DAY_SHORT.map((d, i) => (
                <button key={d} type="button" aria-pressed={day === i} onClick={() => setDay(i)} className={cn('rounded-lg px-3 py-1.5 text-sm font-medium transition-colors', day === i ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}>
                  {d}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="label">Meal</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Meal of the day">
              {SLOT_ORDER.map((s) => (
                <button key={s} type="button" aria-pressed={slot === s} onClick={() => setSlot(s)} className={cn('rounded-lg px-3 py-1.5 text-sm font-medium transition-colors', slot === s ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200')}>
                  {SLOT_LABEL[s]}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="label !mb-0">Servings</span>
            <div className="flex items-center overflow-hidden rounded-xl border border-savora-beige-300 bg-white">
              <button type="button" aria-label="Fewer servings" className="px-3 py-1.5 hover:bg-savora-beige-100" onClick={() => setServings(Math.max(1, portions - 1))}>-</button>
              <span className="w-10 text-center text-sm font-medium" aria-live="polite">{portions}</span>
              <button type="button" aria-label="More servings" className="px-3 py-1.5 hover:bg-savora-beige-100" onClick={() => setServings(Math.min(24, portions + 1))}>+</button>
            </div>
            <span className="text-xs text-savora-brown-400">household of {household}</span>
          </div>

          <div className="rounded-xl bg-savora-beige-50 p-3 text-sm text-savora-brown-700" aria-live="polite">
            {unitCost > 0 ? (
              <p>
                {delta >= 0 ? '+' : '-'}{inr(Math.abs(delta))} this meal
                {view?.budget.weekly ? <> - plan {inr(projected)} of {inr(view.budget.weekly)} (list prices)</> : null}
              </p>
            ) : (
              <p>No price estimate for this recipe yet.</p>
            )}
            {occupant?.recipe && <p className="text-savora-brown-500">Replaces: {occupant.recipe.title}</p>}
            {occupant?.customTitle && !occupant.recipe && <p className="text-savora-brown-500">Replaces the note: {occupant.customTitle}</p>}
            {locked && (
              <p className="mt-1 flex items-center gap-1.5 text-amber-700"><Lock className="h-3.5 w-3.5" aria-hidden /> That meal is locked. Unlock it on the planner first.</p>
            )}
          </div>

          {conflicts.length > 0 && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Contains {conflicts.map((c) => c.replace(/_/g, ' ')).join(', ')} - on your allergen list.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={add} loading={busy} disabled={locked} variant={conflicts.length ? 'danger' : 'primary'}>
              {conflicts.length ? 'Add anyway' : planId === NEW_PLAN ? 'Create plan and add' : 'Add to plan'}
            </Button>
            {added && (
              <span className="text-sm text-savora-green-700">
                Added to {added}. <Link href="/meal-planner" className="font-medium underline">Open planner</Link>
              </span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Recipe page "Smart tools" card: add this recipe to a day / meal of a plan. */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) {
    return (
      <Card data-testid="meal-planner-slot">
        <h3 className="mb-1 flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
          <CalendarPlus className="h-5 w-5 text-savora-green-600" aria-hidden /> Add to meal plan
        </h3>
        <p className="text-sm text-savora-brown-500">
          <Link href={`/login?next=${encodeURIComponent(`/recipes/${recipe._id}`)}`} className="link">Log in</Link> to plan this recipe into your week.
        </p>
      </Card>
    );
  }
  return <Picker recipe={recipe} />;
}
