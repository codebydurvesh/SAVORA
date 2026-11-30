'use client';

import { Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { useDebounce } from '@/hooks/useDebounce';

interface Props {
  onAdd: (text: string) => Promise<void>;
  disabled?: boolean;
}

/** Add an item by typing ("2 kg onions", "milk"); autocompletes from the food library (loaded on first focus). */
export default function AddItemBar({ onAdd, disabled }: Props) {
  const listId = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const search = useRef<((q: string, limit?: number) => { name: string }[]) | null>(null);
  const debounced = useDebounce(text, 150);

  const loadSearch = async () => {
    if (!search.current) {
      const food = await import('@/lib/food');
      search.current = food.searchFoods;
      setReady(true);
    }
  };

  useEffect(() => {
    // the quantity prefix ("2 kg ") is not part of the food name
    const q = debounced.replace(/^[\d./\s]+(kg|g|gm|ml|l|ltr|pcs?|pieces?|dozen)?\s+/i, '').trim();
    if (!search.current || q.length < 2) {
      setOptions([]);
      return;
    }
    setOptions(search.current(q, 6).map((f) => f.name));
  }, [debounced, ready]);

  const submit = async (value: string) => {
    const v = value.trim();
    if (!v || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(v);
      setText('');
      setOptions([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that item');
    } finally {
      setBusy(false);
    }
  };

  const pick = (name: string) => {
    const prefix = text.match(/^[\d./\s]+(kg|g|gm|ml|l|ltr|pcs?|pieces?|dozen)?\s+/i)?.[0] ?? '';
    setText(`${prefix}${name.replace(/\s*\([^)]*\)/, '')}`);
    setOptions([]);
  };

  return (
    <div className="mb-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(text);
        }}
        className="flex gap-2"
      >
        <div className="relative flex-1">
          <input
            value={text}
            maxLength={120}
            disabled={disabled}
            onFocus={() => void loadSearch()}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add an item, e.g. 2 kg onions or milk"
            aria-label="Add an item"
            aria-controls={listId}
            aria-autocomplete="list"
            className="input"
          />
          {options.length > 0 && (
            <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-savora-beige-200 bg-white py-1 shadow-soft-lg">
              {options.map((o) => (
                <li key={o} role="option" aria-selected={false}>
                  <button type="button" onClick={() => pick(o)} className="w-full px-4 py-2 text-left text-sm text-savora-brown-700 hover:bg-savora-beige-100">
                    {o}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button type="submit" loading={busy} disabled={disabled || !text.trim()} leftIcon={<Plus className="h-4 w-4" />}>
          Add
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
