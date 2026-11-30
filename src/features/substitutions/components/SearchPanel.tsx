'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ALLERGEN_IDS, ALLERGEN_LABELS } from '@/lib/food';
import { useIngredientSuggest } from '../hooks/useSubstitutes';
import { CONTEXTS, type Context, type ReasonId } from '../types';
import { Select, cx } from './ui';

export interface Filters {
  qty: string;
  context: Context | 'auto';
  reason: ReasonId;
  allergens: string[];
  diet: string;
  useProfile: boolean;
}

const REASON_CHIPS: { id: ReasonId; label: string; hint: string }[] = [
  { id: 'any', label: 'Any reason', hint: 'Best overall match' },
  { id: 'allergy', label: 'Allergy', hint: 'Avoid allergens' },
  { id: 'diet', label: 'Diet', hint: 'Fit a diet' },
  { id: 'unavailable', label: "I don't have it", hint: 'Prefer what is in my pantry' },
  { id: 'healthier', label: 'Healthier', hint: 'Better nutrition' },
  { id: 'cheaper', label: 'Cheaper', hint: 'Lower cost' },
];

const DIET_OPTIONS = [
  { value: 'vegan', label: 'Vegan' },
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'pescatarian', label: 'Pescatarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'gluten_free', label: 'Gluten-free' },
  { value: 'dairy_free', label: 'Dairy-free' },
  { value: 'keto', label: 'Keto' },
  { value: 'low_carb', label: 'Low carb' },
  { value: 'paleo', label: 'Paleo' },
  { value: 'high_protein', label: 'High protein' },
];

export default function SearchPanel({
  initialText,
  filters,
  onFilters,
  onSubmit,
  loggedIn,
  profileSummary,
}: {
  initialText: string;
  filters: Filters;
  onFilters: (patch: Partial<Filters>) => void;
  onSubmit: (ingredient: string) => void;
  loggedIn: boolean;
  profileSummary?: string;
}) {
  const [text, setText] = useState(initialText);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const { items, loading } = useIngredientSuggest(text);

  useEffect(() => setText(initialText), [initialText]);
  useEffect(() => setActive(-1), [items]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  function choose(name: string) {
    setText(name);
    setOpen(false);
    onSubmit(name);
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && active >= 0 && items[active]) choose(items[active].name);
      else if (text.trim()) choose(text.trim());
    }
  }

  const toggleAllergen = (a: string) =>
    onFilters({ allergens: filters.allergens.includes(a) ? filters.allergens.filter((x) => x !== a) : [...filters.allergens, a] });

  return (
    <div className="rounded-2xl bg-white p-5 shadow-soft">
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem_9rem]">
        <div ref={wrapRef} className="relative">
          <label htmlFor={`${listId}-input`} className="label">
            Ingredient
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" aria-hidden />
            <input
              id={`${listId}-input`}
              role="combobox"
              aria-expanded={open && items.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `${listId}-opt-${active}` : undefined}
              autoComplete="off"
              maxLength={80}
              className="input pl-12 pr-10"
              placeholder="Try butter, maida, hing, buttermilk..."
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={onKey}
            />
            {text && (
              <button
                type="button"
                aria-label="Clear"
                onClick={() => {
                  setText('');
                  setOpen(false);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-savora-brown-400 hover:bg-savora-beige-100"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
          {open && text.trim() && (
            <ul
              id={listId}
              role="listbox"
              aria-label="Ingredient suggestions"
              className="absolute z-20 mt-2 max-h-72 w-full overflow-auto rounded-xl border border-savora-beige-200 bg-white py-1 shadow-soft-lg"
            >
              {items.length === 0 && (
                <li className="px-4 py-3 text-sm text-savora-brown-400" role="presentation">
                  {loading ? 'Searching...' : 'No match: press Enter to search anyway'}
                </li>
              )}
              {items.map((it, i) => (
                <li
                  key={`${it.kind}-${it.id}`}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(it.name)}
                  onMouseEnter={() => setActive(i)}
                  className={cx('flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-sm', i === active ? 'bg-savora-green-50' : 'hover:bg-savora-beige-100')}
                >
                  <span className="font-medium text-savora-brown-800">{it.name}</span>
                  <span className="text-xs text-savora-brown-400">{it.hasSubstitutes ? 'swaps ready' : 'AI can suggest'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <label htmlFor={`${listId}-qty`} className="label">
            Amount (optional)
          </label>
          <input
            id={`${listId}-qty`}
            className="input"
            placeholder="1 cup"
            maxLength={40}
            value={filters.qty}
            onChange={(e) => onFilters({ qty: e.target.value })}
          />
        </div>
        <Select
          label="Cooking context"
          value={filters.context}
          onChange={(e) => onFilters({ context: e.target.value as Context | 'auto' })}
          options={[{ value: 'auto', label: 'Auto' }, ...CONTEXTS.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) }))]}
        />
      </div>

      <div className="mt-4 flex gap-2 overflow-x-auto pb-1 scrollbar-hide" role="group" aria-label="Reason for the swap">
        {REASON_CHIPS.map((r) => (
          <button
            key={r.id}
            type="button"
            title={r.hint}
            aria-pressed={filters.reason === r.id}
            onClick={() => onFilters({ reason: r.id })}
            className={cx(
              'shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-colors',
              filters.reason === r.id ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-600 hover:bg-savora-beige-200'
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      {filters.reason === 'allergy' && (
        <fieldset className="mt-3">
          <legend className="mb-2 text-sm font-medium text-savora-brown-600">Avoid these allergens</legend>
          <div className="flex flex-wrap gap-2">
            {ALLERGEN_IDS.map((a) => (
              <label
                key={a}
                className={cx(
                  'cursor-pointer rounded-full border px-3 py-1.5 text-sm transition-colors',
                  filters.allergens.includes(a) ? 'border-red-300 bg-red-50 text-red-700' : 'border-savora-beige-300 text-savora-brown-600 hover:bg-savora-beige-100'
                )}
              >
                <input type="checkbox" className="sr-only" checked={filters.allergens.includes(a)} onChange={() => toggleAllergen(a)} />
                {ALLERGEN_LABELS[a].split(' (')[0].split(' /')[0]}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {filters.reason === 'diet' && (
        <div className="mt-3 max-w-xs">
          <Select label="Diet" value={filters.diet} placeholder="Choose a diet" options={DIET_OPTIONS} onChange={(e) => onFilters({ diet: e.target.value })} />
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-savora-brown-500">
        {loggedIn ? (
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-savora-green-500" checked={filters.useProfile} onChange={(e) => onFilters({ useProfile: e.target.checked })} />
            Use my allergens, diet and pantry
            {filters.useProfile && profileSummary ? <span className="text-savora-brown-400">({profileSummary})</span> : null}
          </label>
        ) : (
          <span>Log in to use your allergens, diet and pantry automatically.</span>
        )}
        <button type="button" className="btn-primary !px-5 !py-2.5 text-sm" onClick={() => text.trim() && choose(text.trim())} disabled={!text.trim()}>
          Find substitutes
        </button>
      </div>
    </div>
  );
}
