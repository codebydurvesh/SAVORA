'use client';

import { motion } from 'framer-motion';
import { Check, ChevronDown, Loader2, Store, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, AiBadge } from '@/components/ui';
import { getFoodById } from '@/lib/food';
import { cn, formatCurrency } from '@/lib/utils';
import { describeBuy } from '../lib/exporters';
import { formatQuantity, formatWithPieces } from '../lib/units';
import type { ShoppingItemDTO } from '../types';

export interface ItemRowProps {
  item: ShoppingItemDTO;
  shopMode: boolean;
  inCart: boolean;
  onToggle: (item: ShoppingItemDTO) => void;
  onNotes: (item: ShoppingItemDTO, notes: string | null) => Promise<void>;
  onQuantity: (item: ShoppingItemDTO, quantity: number) => Promise<void>;
  onDelete: (item: ShoppingItemDTO) => void;
}

function daysUntil(iso?: string): number | null {
  if (!iso) return null;
  const d = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  return Number.isFinite(d) ? d : null;
}

/** One shopping-list line: check-off, what to buy, price, pantry / store badges, details drawer. */
export default function ItemRow({ item, shopMode, inCart, onToggle, onNotes, onQuantity, onDelete }: ItemRowProps) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(item.notes ?? '');
  const [qty, setQty] = useState(String(Math.round(item.quantity)));
  const [saving, setSaving] = useState(false);
  // keep the editors in sync when the server recomputes the item (merge, re-pack, relink ...)
  useEffect(() => setQty(String(Math.round(item.quantity))), [item.quantity]);
  useEffect(() => setNotes(item.notes ?? ''), [item.notes]);
  const food = item.foodId ? getFoodById(item.foodId) : null;
  const need = item.unquantified ? 'to taste' : formatWithPieces(item.quantity, item.unit, food);
  const buy = describeBuy(item);
  const pantryDays = daysUntil(item.pantryUse[0]?.expiresAt);

  const save = async (fn: () => Promise<void>) => {
    setSaving(true);
    try {
      await fn();
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.li layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -12 }} className="border-b border-savora-beige-200 last:border-0">
      <div className={cn('flex items-start gap-3', shopMode ? 'py-4' : 'py-3')}>
        {item.inPantry ? (
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-savora-green-50 text-savora-green-600" title="Already in your pantry">
            <Check className="h-4 w-4" aria-hidden />
          </span>
        ) : (
          <button
            type="button"
            role="checkbox"
            aria-checked={item.checked}
            aria-label={`${item.checked ? 'Un-check' : 'Check off'} ${item.name}`}
            onClick={() => onToggle(item)}
            className={cn(
              'mt-0.5 flex shrink-0 items-center justify-center rounded-lg border-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400 focus-visible:ring-offset-2',
              shopMode ? 'h-9 w-9' : 'h-6 w-6',
              item.checked ? 'border-savora-green-500 bg-savora-green-500 text-white' : 'border-savora-beige-400 bg-white hover:border-savora-green-400'
            )}
          >
            {item.checked && <Check className={shopMode ? 'h-6 w-6' : 'h-4 w-4'} aria-hidden />}
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('font-medium text-savora-brown-800', shopMode && 'text-lg', (item.checked || item.inPantry) && 'text-savora-brown-400 line-through decoration-savora-brown-300')}>{item.name}</span>
            {item.addedBy === 'ai' && <AiBadge />}
            {item.optional && <Badge variant="beige">optional</Badge>}
            {item.storeIngredient && item.storeMatch?.confidence !== 'low' && (
              <Badge variant={inCart ? 'green' : 'blue'} title="Available in the SAVORA store">
                <Store className="h-3 w-3" aria-hidden /> {inCart ? 'In cart' : 'In store'}
              </Badge>
            )}
            {item.estimated && <Badge variant="amber" title="Approximate quantity or price">~</Badge>}
          </div>
          <p className={cn('mt-0.5 text-sm text-savora-brown-500', shopMode && 'text-base')}>
            {item.inPantry ? (
              <>
                You have {formatQuantity(item.pantryQty, item.unit)}
                {pantryDays !== null && ` (expires in ${Math.max(0, pantryDays)}d)`}
              </>
            ) : (
              <>
                <span className="font-medium text-savora-brown-700">{buy}</span>
                {!item.unquantified && item.pack && !item.pack.loose && <span> · need {need}</span>}
                {item.pantryQty > 0 && (
                  <span className="text-savora-green-700">
                    {' '}
                    · pantry {formatQuantity(item.pantryQty, item.unit)}
                    {pantryDays !== null && ` (expires in ${Math.max(0, pantryDays)}d, use first)`}
                  </span>
                )}
              </>
            )}
          </p>
          {item.notes && !open && <p className="mt-0.5 text-xs italic text-savora-brown-400">{item.notes}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className={cn('text-sm font-medium', item.estimatedCost > 0 ? 'text-savora-brown-700' : 'text-savora-brown-300')}>
            {item.inPantry || item.unquantified ? '' : item.estimatedCost > 0 ? formatCurrency(item.estimatedCost) : 'price ?'}
          </span>
          <button
            type="button"
            aria-label={open ? `Hide details for ${item.name}` : `Show details for ${item.name}`}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg p-1.5 text-savora-brown-400 hover:bg-savora-beige-100 hover:text-savora-brown-600"
          >
            <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        </div>
      </div>

      {open && (
        <div className="mb-3 ml-9 space-y-3 rounded-xl bg-savora-beige-50 p-4 text-sm">
          {item.sources.length > 0 && (
            <p className="text-savora-brown-600">
              <span className="font-medium">For: </span>
              {item.sources.map((s) => s.title).join(', ')}
            </p>
          )}
          {item.prep.length > 0 && <p className="text-savora-brown-500">Prep: {item.prep.join(', ')}</p>}
          {item.pack && !item.unquantified && (
            <p className="text-savora-brown-500">
              Buying {formatQuantity(item.pack.bought, item.unit)}
              {item.pack.leftover > 0 && ` · ${formatQuantity(item.pack.leftover, item.unit)} left over for your pantry`}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-savora-brown-500">Notes</span>
              <input
                value={notes}
                maxLength={200}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => notes.trim() !== (item.notes ?? '') && void save(() => onNotes(item, notes.trim() || null))}
                className="input !py-2 text-sm"
                placeholder="brand, size, where to buy..."
              />
            </label>
            {!item.unquantified && !item.inPantry && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-savora-brown-500">Quantity to buy ({item.unit})</span>
                <input
                  type="number"
                  min={1}
                  inputMode="numeric"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  onBlur={() => Number(qty) > 0 && Number(qty) !== Math.round(item.quantity) && void save(() => onQuantity(item, Number(qty)))}
                  className="input !w-28 !py-2 text-sm"
                />
              </label>
            )}
            {saving && <Loader2 className="mb-2 h-4 w-4 animate-spin text-savora-brown-400" aria-label="Saving" />}
            <button
              type="button"
              onClick={() => onDelete(item)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50"
            >
              <Trash2 className="h-4 w-4" aria-hidden /> Remove
            </button>
          </div>
        </div>
      )}
    </motion.li>
  );
}
