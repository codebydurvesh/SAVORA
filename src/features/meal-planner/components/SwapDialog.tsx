'use client';

import { Trash2 } from 'lucide-react';
import useSWR from 'swr';
import { Badge, Button, Modal, SmartImage, Spinner } from '@/components/ui';
import { cn } from '@/lib/utils';
import { planApi } from '../client';
import { DAY_NAMES, SLOT_LABEL, type Slot } from '../lib/config';
import { inr } from '../lib/format';
import type { MealView } from '../types';

const PORTION_CHOICES = [0.75, 1, 1.25, 1.5];

interface Props {
  planId: string;
  target: { dayIndex: number; slot: Slot } | null;
  current?: MealView;
  onClose: () => void;
  onPick: (recipeId: string, portion: number) => void;
  onPortion: (portion: number) => void;
  onRemove: () => void;
  busy: boolean;
}

/** Top-N alternatives for one slot, ranked by the exact change in the plan objective (with reasons). */
export default function SwapDialog({ planId, target, current, onClose, onPick, onPortion, onRemove, busy }: Props) {
  const key = target ? `/meal-plans/${planId}/alternatives?${target.dayIndex}-${target.slot}` : null;
  const { data, error, isLoading, mutate } = useSWR(key, () => planApi.alternatives(planId, (target as NonNullable<typeof target>).dayIndex, (target as NonNullable<typeof target>).slot, 8), { revalidateOnFocus: false });
  const title = target ? `${DAY_NAMES[target.dayIndex]} ${SLOT_LABEL[target.slot].toLowerCase()}` : '';

  return (
    <Modal open={Boolean(target)} onClose={onClose} title={`Swap ${title}`} description="Ranked by how much each option improves your whole week." size="lg">
      {current?.recipe && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-savora-beige-50 p-3 text-sm">
          <div>
            <p className="text-xs uppercase tracking-wide text-savora-brown-400">Now</p>
            <p className="font-medium text-savora-brown-800">{current.recipe.title}</p>
            <p className="text-xs text-savora-brown-500">{Math.round(current.nutrition.calories)} kcal - {inr(current.estimatedCost)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Portion size">
            <span className="text-xs text-savora-brown-500">Portion</span>
            {PORTION_CHOICES.map((p) => (
              <button key={p} type="button" disabled={busy || current.locked} onClick={() => onPortion(p)} className={cn('rounded-lg px-2.5 py-1 text-xs font-medium disabled:opacity-50', current.portion === p ? 'bg-savora-green-500 text-white' : 'bg-white text-savora-brown-600 hover:bg-savora-beige-100')}>
                x{p}
              </button>
            ))}
            <Button size="sm" variant="danger" onClick={onRemove} disabled={busy || current.locked} leftIcon={<Trash2 className="h-3.5 w-3.5" />}>Remove</Button>
          </div>
          {current.locked && <p className="w-full text-xs text-amber-700">This meal is locked - unlock it on the grid to change it.</p>}
        </div>
      )}

      {isLoading && <Spinner className="py-10" label="Finding alternatives" />}
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
          Could not load alternatives. <button type="button" className="font-medium underline" onClick={() => mutate()}>Try again</button>
        </div>
      )}
      {data && data.alternatives.length === 0 && <p className="py-6 text-center text-sm text-savora-brown-500">No other recipes match your filters for this slot.</p>}
      <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
        {data?.alternatives.map((alt) => (
          <li key={alt.recipe._id} className="flex items-center gap-3 rounded-xl border border-savora-beige-200 p-2.5">
            <SmartImage src={alt.recipe.image?.url} alt={alt.recipe.title} className="h-14 w-14 shrink-0 rounded-lg object-cover" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-savora-brown-800">{alt.recipe.title}</p>
              <div className="mt-0.5 flex flex-wrap gap-1">
                <Badge variant={alt.deltaCost <= 0 ? 'green' : 'beige'}>{alt.deltaCost <= 0 ? '' : '+'}{inr(alt.deltaCost)}</Badge>
                <Badge variant="beige">{alt.deltaKcal >= 0 ? '+' : ''}{alt.deltaKcal} kcal</Badge>
                <Badge variant="beige">{alt.deltaProtein >= 0 ? '+' : ''}{alt.deltaProtein} g protein</Badge>
                {alt.portion !== 1 && <Badge variant="blue">x{alt.portion}</Badge>}
              </div>
              <p className="mt-1 text-xs text-savora-brown-500">{alt.reasons.join(' - ')}</p>
            </div>
            <Button size="sm" onClick={() => onPick(alt.recipe._id, alt.portion)} disabled={busy || current?.locked}>Use</Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
