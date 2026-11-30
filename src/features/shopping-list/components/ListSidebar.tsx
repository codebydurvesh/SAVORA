'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, Tabs } from '@/components/ui';
import { cn, formatCurrency } from '@/lib/utils';
import type { ListStatus, ListSummaryDTO } from '../types';

interface Props {
  status: ListStatus;
  onStatus: (s: ListStatus) => void;
  lists: ListSummaryDTO[] | undefined;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate: (name: string) => Promise<void>;
}

const TABS = [
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Done' },
  { id: 'archived', label: 'Archived' },
];

/** Multiple lists with history: Active / Done / Archived tabs, progress per list, quick "new list". */
export default function ListSidebar({ status, onStatus, lists, loading, error, onRetry, selectedId, onSelect, onCreate }: Props) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      await onCreate(name.trim());
      setName('');
      setAdding(false);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not create the list');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4 !p-4">
      <Tabs tabs={TABS} active={status} onChange={(id) => onStatus(id as ListStatus)} ariaLabel="List history" />

      {loading && !lists && (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-14 w-full" />
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          Could not load your lists.{' '}
          <button type="button" className="font-medium underline" onClick={onRetry}>
            Retry
          </button>
        </p>
      )}
      {lists && lists.length === 0 && <p className="px-1 text-sm text-savora-brown-400">{status === 'active' ? 'No active lists.' : status === 'completed' ? 'Finished trips show up here.' : 'Nothing archived.'}</p>}

      {lists && lists.length > 0 && (
        <ul className="space-y-1.5">
          {lists.map((l) => (
            <li key={l._id}>
              <button
                type="button"
                onClick={() => onSelect(l._id)}
                aria-current={l._id === selectedId ? 'true' : undefined}
                className={cn('w-full rounded-xl px-3 py-2.5 text-left transition-colors', l._id === selectedId ? 'bg-savora-green-50 ring-1 ring-savora-green-300' : 'hover:bg-savora-beige-100')}
              >
                <span className="block truncate font-medium text-savora-brown-800">{l.name}</span>
                <span className="flex items-center justify-between text-xs text-savora-brown-500">
                  <span>
                    {l.checkedCount}/{l.itemCount} bought
                  </span>
                  <span>
                    {l.actualTotal ? `paid ${formatCurrency(l.actualTotal)}` : formatCurrency(l.estimatedCost)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          className="space-y-2"
        >
          <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="List name" aria-label="New list name" className="input !py-2" />
          {problem && (
            <p role="alert" className="text-sm text-red-600">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={busy} disabled={!name.trim()}>
              Create
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" size="sm" className="w-full" onClick={() => setAdding(true)} leftIcon={<Plus className="h-4 w-4" />}>
          New blank list
        </Button>
      )}
    </Card>
  );
}
