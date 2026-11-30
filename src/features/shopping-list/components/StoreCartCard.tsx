'use client';

import { ShoppingCart, Store } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { Badge, Button, Card, useToast } from '@/components/ui';
import { useCart } from '@/contexts/CartContext';
import { cn, formatCurrency } from '@/lib/utils';
import { shoppingApi } from '../client';
import type { StoreMatchDTO } from '../types';

interface Props {
  listId: string;
  /** changes whenever the list changes, so the matches refresh */
  version: string;
}

const CONF_VARIANT = { high: 'green', medium: 'blue', low: 'beige' } as const;

/** Items you can buy in the SAVORA store, with fuzzy-match confidence and an idempotent "add to cart". */
export default function StoreCartCard({ listId, version }: Props) {
  const toast = useToast();
  const cart = useCart();
  const { data, error, isLoading, mutate } = useSWR(['shopping-store', listId, version], () => shoppingApi.store(listId), { revalidateOnFocus: false });
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // High / medium matches that are in stock start selected; low-confidence ones and staples never do.
  useEffect(() => {
    if (!data) return;
    setPicked(new Set(data.matches.filter((m) => m.confidence !== 'low' && m.inStock && !m.staple).map((m) => m.itemId)));
  }, [data]);

  const selected = useMemo(() => (data?.matches ?? []).filter((m) => picked.has(m.itemId)), [data, picked]);
  const total = selected.reduce((s, m) => s + m.cartCost, 0);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** Idempotent: sets the wanted quantity (never adds on top), so a double click cannot double the cart. */
  const addToCart = () => {
    let n = 0;
    for (const m of selected) {
      const existing = cart.items.find((i) => i._id === m.ingredient._id);
      if (existing) {
        if (existing.quantity < m.cartQty) cart.updateQuantity(m.ingredient._id, m.cartQty);
      } else {
        cart.addItem(m.ingredient as Parameters<typeof cart.addItem>[0], m.cartQty);
      }
      n += 1;
    }
    toast.success(`${n} item${n === 1 ? '' : 's'} in your cart`, 'Quantities are whole store units.');
  };

  const inCart = (m: StoreMatchDTO) => cart.items.find((i) => i._id === m.ingredient._id)?.quantity ?? 0;

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
          <Store className="h-5 w-5 text-savora-green-600" aria-hidden /> Buy in the store
        </h3>
        {data && <span className="text-xs text-savora-brown-400">{data.summary.matched}/{data.summary.total} available</span>}
      </div>

      {isLoading && <div className="skeleton h-24 w-full" aria-busy="true" aria-label="Finding store matches" />}
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
          Could not check the store.{' '}
          <button type="button" className="font-medium underline" onClick={() => void mutate()}>
            Retry
          </button>
        </div>
      )}
      {data && data.matches.length === 0 && <p className="text-sm text-savora-brown-500">None of these items are sold in the SAVORA store yet.</p>}

      {data && data.matches.length > 0 && (
        <>
          <ul className="max-h-72 space-y-1 overflow-auto pr-1">
            {data.matches.map((m) => {
              const q = inCart(m);
              return (
                <li key={m.itemId} className="flex items-start gap-2 rounded-lg p-2 hover:bg-savora-beige-50">
                  <input
                    type="checkbox"
                    id={`store-${m.itemId}`}
                    checked={picked.has(m.itemId)}
                    disabled={!m.inStock}
                    onChange={() => toggle(m.itemId)}
                    className="mt-1 h-4 w-4 accent-savora-green-500"
                  />
                  <label htmlFor={`store-${m.itemId}`} className={cn('min-w-0 flex-1 text-sm', !m.inStock && 'opacity-50')}>
                    <span className="font-medium text-savora-brown-800">{m.name}</span>
                    {m.ingredient.name.toLowerCase() !== m.name.toLowerCase() && <span className="text-savora-brown-400"> as {m.ingredient.name}</span>}
                    <span className="block text-xs text-savora-brown-500">
                      {m.cartQty} x {m.ingredient.unit} · {formatCurrency(m.cartCost)}
                      {m.note ? ` · ${m.note}` : ''}
                      {!m.inStock ? ' · out of stock' : ''}
                      {q > 0 ? ` · ${q} in cart` : ''}
                    </span>
                  </label>
                  <Badge variant={CONF_VARIANT[m.confidence]} title={`Match score ${Math.round(m.score * 100)}%`}>
                    {m.confidence}
                  </Badge>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-savora-brown-400">
            The store sells whole units, so quantities round up. List estimate for these items: {formatCurrency(data.summary.listCost)}; in the store: {formatCurrency(data.summary.cartCost)}.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={addToCart} disabled={selected.length === 0} leftIcon={<ShoppingCart className="h-4 w-4" />}>
              Add {selected.length} to cart · {formatCurrency(total)}
            </Button>
            {cart.items.length > 0 && (
              <Link href="/cart" className="text-sm font-medium text-savora-green-700 hover:underline">
                View cart ({cart.items.length})
              </Link>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
