'use client';

import { BookPlus, Check } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Select, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import type { Nutrients } from '@/lib/food/types';
import { nutritionApi } from '../client';
import { useInvalidateNutrition } from '../hooks/useNutrition';
import { defaultMeal, localToday } from '../lib/dates';
import { MEALS, type Meal } from '../types';

interface Props {
  /** log a stored recipe... */
  recipeId?: string;
  /** ...or a custom entry made of these per-serving nutrients */
  perServing?: Nutrients;
  name: string;
  /** servings eaten */
  portion: number;
  className?: string;
}

const MEAL_OPTIONS = MEALS.map((m) => ({ value: m, label: m[0].toUpperCase() + m.slice(1) }));

/** Meal picker + "Add to today's log" (login prompt for guests). */
export default function LogToDiary({ recipeId, perServing, name, portion, className }: Props) {
  const { user, loading } = useAuth();
  const toast = useToast();
  const invalidate = useInvalidateNutrition();
  const [meal, setMeal] = useState<Meal>('lunch');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => setMeal(defaultMeal(new Date().getHours())), []);
  useEffect(() => setDone(false), [portion, recipeId]);

  if (!loading && !user) {
    return (
      <Link href={`/login?next=${encodeURIComponent('/nutrition?tab=log')}`} className="text-sm text-savora-green-600 hover:underline">
        Log in to add this to your food log
      </Link>
    );
  }

  const add = async () => {
    setBusy(true);
    try {
      const date = localToday();
      if (recipeId) await nutritionApi.addEntry({ source: 'recipe', date, meal, recipeId, servings: Math.max(0.25, portion) });
      else if (perServing) await nutritionApi.addEntry({ source: 'custom', date, meal, name: name.slice(0, 100) || 'Analysed meal', servings: Math.max(0.25, portion), nutrients: perServing });
      await invalidate();
      setDone(true);
      toast.success('Added to today\'s log', `${name} - ${portion} serving${portion === 1 ? '' : 's'}`);
    } catch (e) {
      toast.error('Could not add to your log', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={className}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-36">
          <Select label="Meal" options={MEAL_OPTIONS} value={meal} onChange={(e) => setMeal(e.target.value as Meal)} className="!py-2" />
        </div>
        <Button onClick={add} loading={busy} disabled={!user || (!recipeId && !perServing)} leftIcon={done ? <Check className="h-4 w-4" /> : <BookPlus className="h-4 w-4" />} variant={done ? 'secondary' : 'primary'} size="sm">
          {done ? 'Added - add again' : "Add to today's log"}
        </Button>
      </div>
    </div>
  );
}
