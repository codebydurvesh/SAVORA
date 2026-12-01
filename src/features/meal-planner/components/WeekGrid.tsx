'use client';

import Link from 'next/link';
import { ArrowLeftRight, Lock, Plus, RefreshCw, Unlock, X } from 'lucide-react';
import { useState } from 'react';
import { SmartImage } from '@/components/ui';
import { cn } from '@/lib/utils';
import { DAY_NAMES, DAY_SHORT, SLOT_LABEL, SLOT_ORDER, type Slot } from '../lib/config';
import { inr, shortDate } from '../lib/format';
import type { DayView, MealView, PlanView } from '../types';

export interface GridActions {
  onSwap: (dayIndex: number, slot: Slot) => void;
  onToggleLock: (dayIndex: number, slot: Slot, locked: boolean) => void;
  onRegenerate: (dayIndex: number, slot: Slot) => void;
  onRemove: (dayIndex: number, slot: Slot) => void;
  busy: boolean;
}

function IconBtn({ label, onClick, disabled, children, active }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-md p-1.5 text-savora-brown-400 transition-colors hover:bg-savora-beige-100 hover:text-savora-green-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400 disabled:opacity-40',
        active && 'bg-savora-green-50 text-savora-green-700'
      )}
    >
      {children}
    </button>
  );
}

function MealCell({ meal, day, slot, actions }: { meal?: MealView; day: DayView; slot: Slot; actions: GridActions }) {
  const key = `${day.dayIndex}-${slot}`;
  if (!meal) {
    return (
      <button
        type="button"
        data-testid={`cell-${key}`}
        onClick={() => actions.onSwap(day.dayIndex, slot)}
        className="flex h-full min-h-[92px] w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-savora-beige-300 text-xs text-savora-brown-400 transition-colors hover:border-savora-green-300 hover:text-savora-green-700"
      >
        <Plus className="h-4 w-4" aria-hidden />
        Add a meal
      </button>
    );
  }
  if (!meal.recipe) {
    return (
      <div data-testid={`cell-${key}`} className="flex min-h-[92px] flex-col justify-between rounded-xl bg-savora-beige-100/70 p-2.5 text-xs text-savora-brown-500">
        <span className="font-medium italic">{meal.customTitle ?? 'Free slot'}</span>
        <div className="flex justify-end">
          <IconBtn label={meal.locked ? 'Unlock note' : 'Lock note'} active={meal.locked} onClick={() => actions.onToggleLock(day.dayIndex, slot, meal.locked)} disabled={actions.busy}>
            {meal.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </IconBtn>
          <IconBtn label="Pick a recipe for this slot" onClick={() => actions.onSwap(day.dayIndex, slot)} disabled={actions.busy || meal.locked}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </IconBtn>
          <IconBtn label="Remove note" onClick={() => actions.onRemove(day.dayIndex, slot)} disabled={actions.busy || meal.locked}>
            <X className="h-3.5 w-3.5" />
          </IconBtn>
        </div>
      </div>
    );
  }
  return (
    <div
      data-testid={`cell-${key}`}
      className={cn('group flex min-h-[92px] flex-col justify-between rounded-xl border bg-white p-2 shadow-sm transition-shadow hover:shadow-soft', meal.locked ? 'border-savora-green-300 ring-1 ring-savora-green-200' : 'border-savora-beige-200')}
    >
      <div className="flex gap-2">
        <SmartImage src={meal.recipe.image?.url} alt={meal.recipe.title} className="h-11 w-11 shrink-0 rounded-lg object-cover" />
        <div className="min-w-0">
          <Link href={`/recipes/${meal.recipe._id}`} className="line-clamp-2 text-[13px] font-medium leading-tight text-savora-brown-800 hover:text-savora-green-700">
            {meal.recipe.title}
          </Link>
          <p className="mt-0.5 text-[11px] text-savora-brown-500">
            {Math.round(meal.nutrition.calories)} kcal{meal.portion !== 1 ? ` · x${meal.portion}` : ''} · {inr(meal.estimatedCost)}
          </p>
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wide text-savora-brown-400">{meal.source === 'ai' ? 'AI' : meal.source === 'manual' ? 'Yours' : meal.source === 'swap' ? 'Swapped' : ''}</span>
        <div className="flex">
          <IconBtn label={meal.locked ? 'Unlock meal' : 'Lock meal'} active={meal.locked} onClick={() => actions.onToggleLock(day.dayIndex, slot, meal.locked)} disabled={actions.busy}>
            {meal.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </IconBtn>
          <IconBtn label="Swap for an alternative" onClick={() => actions.onSwap(day.dayIndex, slot)} disabled={actions.busy}>
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </IconBtn>
          <IconBtn label="Regenerate this meal" onClick={() => actions.onRegenerate(day.dayIndex, slot)} disabled={actions.busy || meal.locked}>
            <RefreshCw className="h-3.5 w-3.5" />
          </IconBtn>
          <IconBtn label="Remove meal" onClick={() => actions.onRemove(day.dayIndex, slot)} disabled={actions.busy || meal.locked}>
            <X className="h-3.5 w-3.5" />
          </IconBtn>
        </div>
      </div>
    </div>
  );
}

const slotsInPlan = (plan: PlanView): Slot[] => {
  const used = new Set<Slot>(plan.settings?.slots ?? []);
  for (const d of plan.days) for (const m of d.meals) used.add(m.slot);
  return SLOT_ORDER.filter((s) => used.has(s));
};

/** Weekly calendar: 7 day columns x slot rows on desktop; a day selector + stacked slot cards on mobile. */
export default function WeekGrid({ plan, todayIndex, actions }: { plan: PlanView; todayIndex: number; actions: GridActions }) {
  const [selected, setSelected] = useState(todayIndex >= 0 ? todayIndex : 0);
  const slots = slotsInPlan(plan);
  const dayKcal = (d: DayView) => d.meals.reduce((s, m) => s + (m.recipe ? m.nutrition.calories : 0), 0);
  const target = (d: number) => plan.analysis.days.find((x) => x.dayIndex === d)?.target.calories ?? plan.targets.calories;
  const mealAt = (d: DayView, s: Slot) => d.meals.find((m) => m.slot === s);

  return (
    <div data-testid="week-grid">
      {/* desktop */}
      <div className="hidden overflow-x-auto md:block">
        <div className="grid min-w-[780px] grid-cols-[64px_repeat(7,minmax(0,1fr))] gap-2">
          <div />
          {plan.days.map((d) => (
            <div key={d.dayIndex} className={cn('rounded-xl px-2 py-1.5 text-center', d.dayIndex === todayIndex ? 'bg-savora-green-50 ring-1 ring-savora-green-300' : 'bg-savora-beige-50')}>
              <p className="text-sm font-semibold text-savora-brown-800">{DAY_SHORT[d.dayIndex]}</p>
              <p className="text-[11px] text-savora-brown-500">{shortDate(d.date)}</p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-savora-beige-200" title={`${Math.round(dayKcal(d))} of ${target(d.dayIndex)} kcal`}>
                <div className="h-full rounded-full bg-savora-green-500" style={{ width: `${Math.min(100, (dayKcal(d) / Math.max(1, target(d.dayIndex))) * 100)}%` }} />
              </div>
              {d.fasting && <p className="mt-0.5 text-[10px] font-medium text-amber-700">light day</p>}
            </div>
          ))}
          {slots.map((slot) => (
            <div key={slot} className="contents">
              <div className="flex items-center text-xs font-medium uppercase tracking-wider text-savora-green-600">{SLOT_LABEL[slot]}</div>
              {plan.days.map((d) => (
                <MealCell key={`${d.dayIndex}-${slot}`} day={d} slot={slot} meal={mealAt(d, slot)} actions={actions} />
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* mobile */}
      <div className="md:hidden">
        <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 scrollbar-hide" role="tablist" aria-label="Day of the week">
          {plan.days.map((d) => (
            <button
              key={d.dayIndex}
              type="button"
              role="tab"
              aria-selected={selected === d.dayIndex}
              onClick={() => setSelected(d.dayIndex)}
              className={cn('shrink-0 rounded-xl px-3.5 py-2 text-center text-sm transition-colors', selected === d.dayIndex ? 'bg-savora-green-500 text-white' : d.dayIndex === todayIndex ? 'bg-savora-green-50 text-savora-green-700' : 'bg-savora-beige-100 text-savora-brown-600')}
            >
              <span className="block font-semibold">{DAY_SHORT[d.dayIndex]}</span>
              <span className="block text-[10px] opacity-80">{shortDate(d.date)}</span>
            </button>
          ))}
        </div>
        {plan.days
          .filter((d) => d.dayIndex === selected)
          .map((d) => (
            <div key={d.dayIndex} className="space-y-2">
              <p className="text-sm text-savora-brown-500">
                {DAY_NAMES[d.dayIndex]} - {Math.round(dayKcal(d))} of {target(d.dayIndex)} kcal{d.fasting ? ' (light day)' : ''}
              </p>
              {slots.map((slot) => (
                <div key={slot}>
                  <p className="mb-1 text-xs font-medium uppercase tracking-wider text-savora-green-600">{SLOT_LABEL[slot]}</p>
                  <MealCell day={d} slot={slot} meal={mealAt(d, slot)} actions={actions} />
                </div>
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}
