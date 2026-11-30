'use client';

import { ChevronLeft, ChevronRight, Flame, Minus, NotebookPen, Plus, Target, Trash2, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Button, Card, EmptyState, Spinner, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { nutritionApi } from '../client';
import { useCoach, useDayLog, useInvalidateNutrition, useRangeLog } from '../hooks/useNutrition';
import { addDays, defaultMeal, formatDayShort, localToday } from '../lib/dates';
import { FIBRE_G_PER_1000_KCAL, WHO_SODIUM_LIMIT_MG } from '../data/daily-values';
import { MEALS, type LogEntry, type Meal } from '../types';
import AddEntryDialog from './AddEntryDialog';
import CoachCard from './CoachCard';
import ProgressRings, { MiniBar } from './ProgressRings';
import TrendChart from './TrendChart';

const MEAL_LABEL: Record<Meal, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };

function Chip({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-savora-beige-50 px-4 py-3">
      <span className="text-savora-green-600">{icon}</span>
      <div>
        <p className="text-lg font-bold leading-tight text-savora-brown-800">{value}</p>
        <p className="text-xs text-savora-brown-500">{label}</p>
      </div>
    </div>
  );
}

function EntryRow({ entry, onChange, busy }: { entry: LogEntry; onChange: (id: string, amount: number) => void; busy: boolean }) {
  const unit = entry.portion.unit;
  const step = unit === 'g' ? 25 : 0.5;
  const min = unit === 'g' ? 1 : 0.25;
  const max = unit === 'g' ? 5000 : 20;
  const adjust = (dir: 1 | -1) => onChange(entry._id, Math.min(max, Math.max(min, Math.round((entry.portion.amount + dir * step) * 100) / 100)));
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="truncate font-medium text-savora-brown-800">{entry.name}</p>
        <p className="text-xs text-savora-brown-400">
          {entry.portion.amount} {unit === 'g' ? 'g' : entry.portion.amount === 1 ? 'serving' : 'servings'} - P {Math.round(entry.nutrients.protein)} C {Math.round(entry.nutrients.carbs)} F {Math.round(entry.nutrients.fat)}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="w-16 text-right text-sm font-semibold tabular-nums text-savora-brown-800">{Math.round(entry.nutrients.calories)} kcal</span>
        <div className="inline-flex items-center rounded-lg bg-savora-beige-100">
          <button type="button" disabled={busy || entry.portion.amount <= min} onClick={() => adjust(-1)} aria-label={`Decrease portion of ${entry.name}`} className="rounded-lg p-1.5 text-savora-brown-600 hover:bg-white disabled:opacity-40"><Minus className="h-3.5 w-3.5" /></button>
          <button type="button" disabled={busy || entry.portion.amount >= max} onClick={() => adjust(1)} aria-label={`Increase portion of ${entry.name}`} className="rounded-lg p-1.5 text-savora-brown-600 hover:bg-white disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></button>
        </div>
        <button type="button" disabled={busy} onClick={() => onChange(entry._id, -1)} aria-label={`Remove ${entry.name}`} className="rounded-lg p-1.5 text-savora-brown-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button>
      </div>
    </li>
  );
}

export default function LogTab({ onOpenCalculator }: { onOpenCalculator: () => void }) {
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const invalidate = useInvalidateNutrition();
  const enabled = !!user;

  const [today, setToday] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [range, setRange] = useState<7 | 30>(7);
  const [dialog, setDialog] = useState<{ open: boolean; meal: Meal }>({ open: false, meal: 'lunch' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = localToday();
    setToday(t);
    setDate(t);
  }, []);

  const day = useDayLog(date, enabled);
  const trend = useRangeLog(range, today, enabled);
  const week = useRangeLog(7, today, enabled);
  const loggedWeek = week.data?.stats.loggedDays ?? 0;
  const coach = useCoach(today, enabled && loggedWeek >= 3);

  const grouped = useMemo(() => {
    const g: Record<Meal, LogEntry[]> = { breakfast: [], lunch: [], dinner: [], snack: [] };
    for (const e of day.data?.entries ?? []) g[e.meal].push(e);
    return g;
  }, [day.data]);

  if (authLoading || !today || !date) return <Spinner size="lg" className="py-16" label="Loading your log" />;

  if (!user) {
    return (
      <Card>
        <EmptyState
          icon={NotebookPen}
          title="Log in to keep a food diary"
          description="Track what you eat against your daily targets, see 7- and 30-day trends and get coaching insights."
          action={<Button href={`/login?next=${encodeURIComponent('/nutrition?tab=log')}`}>Log in</Button>}
        />
      </Card>
    );
  }

  const change = async (id: string, amount: number) => {
    setBusy(true);
    try {
      if (amount < 0) await nutritionApi.deleteEntry(id);
      else await nutritionApi.patchEntry(id, { amount });
      await invalidate();
    } catch (e) {
      toast.error('Could not update your log', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const d = day.data;
  const targets = d?.targets;
  const isToday = date === today;
  const stats = trend.data?.stats;

  return (
    <div className="space-y-6">
      {/* date navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <p className="min-w-[10rem] text-center font-serif text-xl font-semibold text-savora-brown-800">{isToday ? 'Today' : formatDayShort(date)}</p>
          <Button variant="outline" size="sm" aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}><ChevronRight className="h-4 w-4" /></Button>
          {!isToday && <Button variant="ghost" size="sm" onClick={() => setDate(today)}>Back to today</Button>}
        </div>
        <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setDialog({ open: true, meal: defaultMeal(new Date().getHours()) })}>Add food</Button>
      </div>

      {day.error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <span>Could not load this day.</span>
          <Button size="sm" variant="danger" onClick={() => day.mutate()}>Retry</Button>
        </div>
      ) : !d || !targets ? (
        <Spinner size="lg" className="py-12" label="Loading this day" />
      ) : (
        <>
          <Card>
            {targets.isDefault && (
              <p className="mb-4 flex flex-wrap items-center gap-2 rounded-xl bg-savora-beige-50 p-3 text-sm text-savora-brown-600">
                <Target className="h-4 w-4 text-savora-green-600" aria-hidden /> Using default targets ({targets.calories} kcal).
                <button type="button" onClick={onOpenCalculator} className="font-medium text-savora-green-600 underline-offset-2 hover:underline">Set your own in the Calculator</button>
              </p>
            )}
            <ProgressRings totals={d.totals} targets={targets} />
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <MiniBar label="Fibre" value={d.totals.fiber} target={Math.round((FIBRE_G_PER_1000_KCAL * targets.calories) / 1000)} unit="g" />
              <MiniBar label="Sodium" value={d.totals.sodium} target={WHO_SODIUM_LIMIT_MG} unit="mg" limit />
            </div>
          </Card>

          <Card>
            {d.entries.length === 0 && (
              <EmptyState
                icon={NotebookPen}
                title={isToday ? 'Nothing logged yet today' : 'Nothing logged this day'}
                description="Add a recipe, a food or a custom meal to start tracking."
                action={<Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setDialog({ open: true, meal: defaultMeal(new Date().getHours()) })}>Add your first meal</Button>}
              />
            )}
            {d.entries.length > 0 && (
              <div className="space-y-5">
                {MEALS.map((m) => (
                  <section key={m} aria-label={MEAL_LABEL[m]}>
                    <div className="flex items-center justify-between border-b border-savora-beige-200 pb-1">
                      <h3 className="font-serif text-lg font-semibold text-savora-brown-800">{MEAL_LABEL[m]}</h3>
                      <div className="flex items-center gap-3">
                        <span className="text-sm text-savora-brown-500 tabular-nums">{Math.round(d.byMeal[m].calories)} kcal</span>
                        <button type="button" onClick={() => setDialog({ open: true, meal: m })} className="rounded-lg p-1 text-savora-green-600 hover:bg-savora-green-50" aria-label={`Add to ${MEAL_LABEL[m]}`}><Plus className="h-4 w-4" /></button>
                      </div>
                    </div>
                    {grouped[m].length === 0 ? (
                      <p className="py-2 text-sm text-savora-brown-300">Nothing here</p>
                    ) : (
                      <ul className="divide-y divide-savora-beige-100">
                        {grouped[m].map((e) => (
                          <EntryRow key={e._id} entry={e} onChange={change} busy={busy} />
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <CoachCard data={coach.data} loading={coach.isLoading || week.isLoading} error={!!coach.error} loggedDays={loggedWeek} />
        <Card className="h-full">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Trend</h3>
            <div className="inline-flex rounded-xl bg-savora-beige-100 p-1" role="group" aria-label="Trend range">
              {([7, 30] as const).map((r) => (
                <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)} className={cn('rounded-lg px-3 py-1 text-sm font-medium', range === r ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500')}>
                  {r} days
                </button>
              ))}
            </div>
          </div>
          {trend.error ? (
            <p className="text-sm text-savora-brown-500">The trend could not load. <button type="button" className="underline" onClick={() => trend.mutate()}>Retry</button></p>
          ) : !trend.data ? (
            <Spinner size="md" className="py-10" />
          ) : stats && stats.loggedDays === 0 ? (
            <p className="py-8 text-center text-sm text-savora-brown-500">No logged days in this period yet.</p>
          ) : (
            <>
              <TrendChart days={trend.data.days} target={trend.data.targets.calories} />
              {stats && (
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Chip icon={<Flame className="h-5 w-5" />} label="Average per logged day" value={`${stats.avgCalories} kcal`} />
                  <Chip icon={<Target className="h-5 w-5" />} label="Days on target" value={`${stats.adherencePct}%`} />
                  <Chip icon={<Trophy className="h-5 w-5" />} label="Logging streak" value={`${stats.streak} day${stats.streak === 1 ? '' : 's'}`} />
                  <Chip icon={<NotebookPen className="h-5 w-5" />} label="Days logged" value={`${stats.loggedDays}/${stats.days}`} />
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <p className="text-xs text-savora-brown-400">
        Logged amounts are estimates. <Link href="/nutrition?tab=calculator" onClick={(e) => { e.preventDefault(); onOpenCalculator(); }} className="underline">Adjust your targets</Link>
      </p>

      <AddEntryDialog open={dialog.open} onClose={() => setDialog((s) => ({ ...s, open: false }))} date={date} defaultMeal={dialog.meal} onAdded={() => void invalidate()} />
    </div>
  );
}
