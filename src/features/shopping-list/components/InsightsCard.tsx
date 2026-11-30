'use client';

import { History, Plus } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Card } from '@/components/ui';
import { shoppingApi } from '../client';

interface Props {
  /** quick-add a frequent item to the open list (omit when no active list is open) */
  onAdd?: (name: string) => Promise<void>;
}

/** Shopping habits: how close the estimates were to what you paid, and your usual items as one-tap chips. */
export default function InsightsCard({ onAdd }: Props) {
  const { data, error } = useSWR('shopping-insights', shoppingApi.insights, { revalidateOnFocus: false });
  const [adding, setAdding] = useState<string | null>(null);
  if (error || !data) return null; // nice-to-have: never blocks the page
  const { accuracy, frequent } = data;
  if (accuracy.n === 0 && frequent.length === 0) return null;

  return (
    <Card className="space-y-3 !p-4">
      <h3 className="flex items-center gap-2 font-serif text-base font-semibold text-savora-brown-800">
        <History className="h-4 w-4 text-savora-green-600" aria-hidden /> Your habits
      </h3>
      {accuracy.meanAbsPctError !== null && (
        <p className="text-sm text-savora-brown-600">
          Estimates were within <span className="font-semibold">{Math.round(accuracy.meanAbsPctError * 100)}%</span> of what you paid across {accuracy.n} trip{accuracy.n === 1 ? '' : 's'}.
          {accuracy.n >= 3 && Math.abs(accuracy.factor - 1) >= 0.03 && <> You usually pay about {Math.round(Math.abs(accuracy.factor - 1) * 100)}% {accuracy.factor > 1 ? 'more' : 'less'} than estimated.</>}
        </p>
      )}
      {frequent.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-savora-brown-500">Your usual items</p>
          <div className="flex flex-wrap gap-1.5">
            {frequent.map((f) => (
              <button
                key={f.name}
                type="button"
                disabled={!onAdd || adding === f.name}
                onClick={async () => {
                  if (!onAdd) return;
                  setAdding(f.name);
                  try {
                    await onAdd(f.name);
                  } finally {
                    setAdding(null);
                  }
                }}
                title={`On ${f.count} of your lists`}
                className="inline-flex items-center gap-1 rounded-full border border-savora-beige-300 px-2.5 py-1 text-xs text-savora-brown-600 hover:bg-savora-beige-100 disabled:opacity-60"
              >
                {onAdd && <Plus className="h-3 w-3" aria-hidden />}
                {f.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
