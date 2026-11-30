'use client';

import { Lightbulb, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { AiBadge, Badge, Button, Card } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { shoppingApi } from '../client';
import type { SuggestionDTO, SuggestionsResponse } from '../types';

interface Props {
  listId: string;
  /** adds one suggestion to the list (the page owns the list state) */
  onAdd: (s: SuggestionDTO) => Promise<void>;
}

/** "Did you forget?": runs only when asked (protects the AI quota), shows the engine used, one-tap add. */
export default function SuggestionsCard({ listId, onAdd }: Props) {
  const [res, setRes] = useState<SuggestionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  const run = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      setRes(await shoppingApi.suggestions(listId, refresh));
    } catch (e) {
      setError(e instanceof ApiClientError || e instanceof Error ? e.message : 'Could not get suggestions');
    } finally {
      setLoading(false);
    }
  };

  const add = async (s: SuggestionDTO) => {
    setAdding(s.name);
    try {
      await onAdd(s);
      setRes((r) => (r ? { ...r, suggestions: r.suggestions.filter((x) => x.name !== s.name) } : r));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that item');
    } finally {
      setAdding(null);
    }
  };

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
          <Lightbulb className="h-5 w-5 text-savora-green-600" aria-hidden /> Did you forget?
        </h3>
        {res && (res.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige" title="Suggested by built-in cooking rules">Smart rules</Badge>)}
      </div>

      {!res && !loading && !error && (
        <>
          <p className="text-sm text-savora-brown-500">Check for staples and finishing touches your recipes usually need.</p>
          <Button variant="secondary" size="sm" onClick={() => void run()}>
            Check what I may be missing
          </Button>
        </>
      )}

      {loading && (
        <div className="space-y-2" aria-busy="true" aria-label="Thinking about what you may be missing">
          <div className="skeleton h-10 w-full" />
          <div className="skeleton h-10 w-full" />
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
          <button type="button" onClick={() => void run()} className="ml-2 font-medium underline">
            Try again
          </button>
        </div>
      )}

      {res && !loading && (
        <>
          {res.meta.engine === 'rules' && <p className="text-xs text-savora-brown-400">AI is not available right now, so these come from the built-in cooking rules.</p>}
          {res.suggestions.length === 0 ? (
            <p className="text-sm text-savora-brown-500">Nothing obvious is missing. Happy cooking!</p>
          ) : (
            <ul className="space-y-2">
              {res.suggestions.map((s) => (
                <li key={s.name} className="flex items-start gap-3 rounded-xl bg-savora-beige-50 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-savora-brown-800">{s.name}</p>
                    <p className="text-sm text-savora-brown-500">{s.reason}</p>
                  </div>
                  <Button size="sm" variant="outline" loading={adding === s.name} onClick={() => void add(s)} leftIcon={<Plus className="h-4 w-4" />} aria-label={`Add ${s.name} to the list`}>
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={() => void run(true)} className="inline-flex items-center gap-1.5 text-xs font-medium text-savora-green-700 hover:underline">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Check again
          </button>
        </>
      )}
    </Card>
  );
}
