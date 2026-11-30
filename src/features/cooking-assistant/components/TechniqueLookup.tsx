'use client';

import { BookOpen, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { GLOSSARY } from '../data/glossary';
import { getBaseIndex, search } from '../lib/knowledge';

/** Guest-friendly technique lookup (client-side BM25 over the glossary): no account and no AI needed. */
export default function TechniqueLookup({ className }: { className?: string }) {
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const query = q.trim();
    if (query.length < 2) return [];
    return search(getBaseIndex(), query, 3, ['glossary']).filter((h) => h.score > 1);
  }, [q]);
  const suggestions = GLOSSARY.slice(0, 8).map((g) => g.term.replace(/\s*\(.*\)$/, ''));

  return (
    <section className={className} aria-label="Technique lookup">
      <label className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-savora-brown-700" htmlFor="technique-q">
        <BookOpen className="h-4 w-4 text-savora-green-500" aria-hidden /> Look up a cooking term
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-savora-brown-400" aria-hidden />
        <input
          id="technique-q"
          value={q}
          onChange={(e) => setQ(e.target.value.slice(0, 60))}
          placeholder="deglaze, tadka, blanch..."
          className="w-full rounded-xl border border-savora-beige-300 bg-white py-2.5 pl-9 pr-3 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-savora-green-400"
        />
      </div>
      {results.length === 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => setQ(s)} className="rounded-full bg-savora-beige-100 px-2.5 py-1 text-xs text-savora-brown-600 hover:bg-savora-beige-200">
              {s}
            </button>
          ))}
        </div>
      ) : (
        <ul className="mt-2 space-y-2">
          {results.map((r) => (
            <li key={r.doc.id} className="rounded-xl bg-white p-3 text-sm shadow-soft">
              <p className="font-semibold text-savora-brown-800">{r.doc.title}</p>
              <p className="text-savora-brown-600">{r.doc.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
