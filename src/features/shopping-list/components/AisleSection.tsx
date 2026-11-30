'use client';

import { AnimatePresence } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cn, formatCurrency } from '@/lib/utils';
import type { ItemGroup } from '../lib/aisles';
import type { ShoppingItemDTO } from '../types';
import ItemRow, { type ItemRowProps } from './ItemRow';

interface Props extends Omit<ItemRowProps, 'item' | 'inCart'> {
  group: ItemGroup<ShoppingItemDTO>;
  cartIds: Set<string>;
  /** staples / pantry groups start collapsed */
  defaultOpen?: boolean;
  onCheckAisle?: (aisle: string, check: boolean) => void;
}

/** One aisle of the store walk with its own progress bar and "check all" shortcut. */
export default function AisleSection({ group, cartIds, defaultOpen = true, onCheckAisle, ...row }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const buyable = group.items.filter((i) => !i.inPantry);
  const done = buyable.filter((i) => i.checked).length;
  const cost = buyable.reduce((s, i) => s + i.estimatedCost, 0);
  const pct = buyable.length ? Math.round((done / buyable.length) * 100) : 0;
  const allDone = buyable.length > 0 && done === buyable.length;

  return (
    <section aria-label={group.label} className="mb-2">
      <div className="flex items-center gap-2 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400"
        >
          <ChevronRight className={cn('h-4 w-4 shrink-0 text-savora-brown-400 transition-transform', open && 'rotate-90')} aria-hidden />
          <h3 className="font-serif text-lg font-semibold text-savora-brown-800">{group.label}</h3>
          <span className="text-sm text-savora-brown-400">
            {group.kind === 'aisle' ? `${done}/${buyable.length}` : group.items.length}
          </span>
        </button>
        {group.kind === 'aisle' && (
          <>
            <span className="hidden text-sm text-savora-brown-500 sm:inline">{cost > 0 ? formatCurrency(cost) : ''}</span>
            {onCheckAisle && (
              <button
                type="button"
                onClick={() => onCheckAisle(group.label, !allDone)}
                className="rounded-lg px-2 py-1 text-xs font-medium text-savora-green-700 hover:bg-savora-green-50"
              >
                {allDone ? 'Uncheck all' : 'Check all'}
              </button>
            )}
          </>
        )}
      </div>
      {group.kind === 'aisle' && (
        <div className="mb-1 h-1 overflow-hidden rounded-full bg-savora-beige-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${group.label} progress`}>
          <div className="h-full rounded-full bg-savora-green-400 transition-all" style={{ width: `${pct}%` }} />
        </div>
      )}
      {open && (
        <ul>
          <AnimatePresence initial={false}>
            {group.items.map((item) => (
              <ItemRow key={item._id} item={item} inCart={cartIds.has(item.storeIngredient ?? '')} {...row} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
