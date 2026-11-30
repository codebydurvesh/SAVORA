'use client';

import { ArrowRight, Flame } from 'lucide-react';
import { useState } from 'react';
import { usePopular } from '../hooks/useSubstitutes';
import { cx } from './ui';

/** Curated + community-voted popular swaps. Works without AI. Click one to search it. */
export default function PopularSwaps({ onPick }: { onPick: (fromName: string) => void }) {
  const { items, loading, error, reload } = usePopular();
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section className="rounded-2xl bg-white p-4 shadow-soft" aria-labelledby="popular-swaps-heading">
      <h2 id="popular-swaps-heading" className="mb-3 flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
        <Flame className="h-5 w-5 text-savora-green-600" aria-hidden /> Popular swaps
      </h2>
      {loading && (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-9 animate-pulse rounded-xl bg-savora-beige-100" />
          ))}
        </div>
      )}
      {error && !loading && (
        <p className="text-sm text-savora-brown-500">
          Could not load popular swaps.{' '}
          <button className="link" onClick={reload}>
            Retry
          </button>
        </p>
      )}
      <ul className="space-y-1.5">
        {items.map((p) => {
          const key = `${p.from}>${p.to}`;
          const expanded = open === key;
          return (
            <li key={key}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onPick(p.fromName)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-savora-brown-700 transition-colors hover:bg-savora-beige-100"
                >
                  <span className="truncate font-medium">{p.fromName}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-savora-brown-300" aria-hidden />
                  <span className="truncate text-savora-green-700">{p.toName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : key)}
                  aria-expanded={expanded}
                  aria-label={`Why ${p.fromName} to ${p.toName} works`}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs text-savora-brown-400 hover:bg-savora-beige-100"
                >
                  {expanded ? 'Hide' : 'Why?'}
                </button>
              </div>
              <div className={cx('overflow-hidden px-3 text-xs text-savora-brown-500 transition-all', expanded ? 'max-h-40 pb-2' : 'max-h-0')}>
                <p>
                  <span className="font-medium text-savora-brown-600">Ratio {p.ratioLabel}.</span> {p.why}
                </p>
                {typeof p.votes === 'number' && p.votes > 0 && <p className="mt-1 text-savora-green-700">{p.votes} cooks recommend this swap</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
