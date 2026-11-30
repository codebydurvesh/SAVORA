'use client';

import { Search, Sparkles, X } from 'lucide-react';
import { useCallback, useState, type FormEvent } from 'react';
import { AiBadge, Badge, Button, Card, EmptyState } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { postMood } from '../client';
import { MOOD_EXAMPLES, chipsOf } from '../lib/moodParser';
import type { MoodFilters, MoodResponse, RecItem } from '../types';
import RecCard, { RecCardSkeleton } from './RecCard';

interface Props {
  /** true while mood results replace the regular tabs */
  onActiveChange: (active: boolean) => void;
  onDismissItem: (item: RecItem) => void;
  hidden: Set<string>;
}

/** Natural-language mood search: type a craving, see what the AI understood (removable chips), get ranked recipes. */
export default function MoodSearch({ onActiveChange, onDismissItem, hidden }: Props) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<MoodResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (body: { query?: string; filters?: MoodFilters }) => {
      setLoading(true);
      setError(null);
      onActiveChange(true);
      try {
        setResult(await postMood(body));
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Mood search is unavailable right now. Please try again.');
        setResult(null);
      } finally {
        setLoading(false);
      }
    },
    [onActiveChange]
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (q.length >= 2) void run({ query: q });
  };

  const clear = () => {
    setResult(null);
    setError(null);
    setQuery('');
    onActiveChange(false);
  };

  const chips = result ? chipsOf(result.parsed) : [];
  const items = (result?.items ?? []).filter((i) => !hidden.has(i.recipe._id));
  const active = loading || !!result || !!error;

  return (
    <div className="mb-8">
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row" role="search" aria-label="Mood search">
          <div className="relative flex-1">
            <Sparkles className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-green-500" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={200}
              placeholder="Something spicy and quick for a rainy evening…"
              aria-label="Describe what you feel like eating"
              className="input pl-12"
            />
          </div>
          <Button type="submit" loading={loading} disabled={query.trim().length < 2} leftIcon={<Search className="h-4 w-4" aria-hidden />}>
            Find
          </Button>
        </form>
        {!active && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-savora-brown-400">
            Try:
            {MOOD_EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setQuery(ex);
                  void run({ query: ex });
                }}
                className="rounded-full bg-savora-beige-100 px-3 py-1 text-savora-brown-600 transition-colors hover:bg-savora-beige-200"
              >
                {ex}
              </button>
            ))}
          </div>
        )}

        {result && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-savora-beige-100 pt-4">
            <span className="text-sm text-savora-brown-500">Understood:</span>
            {chips.length === 0 && <span className="text-sm text-savora-brown-400">no specific filters, so these are picks for you</span>}
            {chips.map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-savora-green-50 py-1 pl-3 pr-1.5 text-xs text-savora-green-700">
                {c.label}
                <button
                  type="button"
                  onClick={() => void run({ filters: c.remove(result.parsed) })}
                  aria-label={`Remove filter ${c.label}`}
                  className="rounded-full p-0.5 hover:bg-savora-green-100"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </span>
            ))}
            <span className="ml-auto">{result.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige">Smart rules</Badge>}</span>
          </div>
        )}
      </Card>

      {active && (
        <div className="mt-6" aria-live="polite">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-serif text-xl font-semibold text-savora-brown-800">Results for your craving</h2>
            <button type="button" onClick={clear} className="text-sm text-savora-brown-400 underline-offset-2 hover:underline">
              Clear
            </button>
          </div>

          {result && result.meta.relaxed.length > 0 && (
            <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Not many recipes matched exactly, so we relaxed the {result.meta.relaxed.join(' and ')} limit. Your dietary restrictions were never relaxed.
            </p>
          )}

          {loading ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <RecCardSkeleton key={i} />
              ))}
            </div>
          ) : error ? (
            <EmptyState
              icon={Search}
              title="That search did not work"
              description={error}
              action={<Button onClick={() => void run(query.trim() ? { query: query.trim() } : { filters: result?.parsed })}>Try again</Button>}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matches for that craving"
              description="Try fewer constraints: remove a chip above, or describe the mood in different words. Your dietary profile is always applied."
              action={<Button variant="secondary" onClick={clear}>Back to discovery</Button>}
            />
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <RecCard key={item.recipe._id} item={item} source="mood" actions onDismiss={onDismissItem} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
