'use client';

import { useCallback, useRef } from 'react';
import useSWR from 'swr';
import { shoppingApi, type AddItemBody } from '../client';
import type { ListStatus, ListSummaryDTO, ShoppingListDTO } from '../types';

/** Lists of one status tab. Pass `enabled=false` (logged out) to skip the request entirely. */
export function useShoppingLists(status: ListStatus | 'all', enabled = true) {
  const swr = useSWR<ListSummaryDTO[]>(enabled ? ['shopping-lists', status] : null, () => shoppingApi.lists(status), {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  return swr;
}

const withChecked = (l: ShoppingListDTO): ShoppingListDTO => ({
  ...l,
  totals: { ...l.totals, checkedCount: l.items.filter((i) => i.checked && !i.inPantry).length },
});

/**
 * One list with optimistic mutations. Check-offs update the screen immediately, are sent per item in order
 * (so rapid taps cannot reach the server out of order) with an explicit boolean (never a toggle), and roll that
 * item back if the request fails. The list is re-synced once a burst of taps has drained.
 */
export function useShoppingList(id: string | null) {
  const swr = useSWR<ShoppingListDTO>(id ? ['shopping-list', id] : null, () => shoppingApi.get(id as string), { revalidateOnFocus: false });
  const { data: list, mutate } = swr;
  const queues = useRef(new Map<string, Promise<unknown>>());
  const pending = useRef(0);

  const patchLocal = useCallback(
    (fn: (l: ShoppingListDTO) => ShoppingListDTO) => mutate((cur) => (cur ? withChecked(fn(cur)) : cur), { revalidate: false }),
    [mutate]
  );

  const setChecked = useCallback(
    async (itemId: string, checked: boolean) => {
      if (!id) return;
      await patchLocal((l) => ({ ...l, items: l.items.map((i) => (i._id === itemId ? { ...i, checked } : i)) }));
      pending.current += 1;
      const prev = queues.current.get(itemId) ?? Promise.resolve();
      const next = prev
        .catch(() => undefined)
        .then(() => shoppingApi.patchItem(id, itemId, { checked }))
        .catch(async (err) => {
          await patchLocal((l) => ({ ...l, items: l.items.map((i) => (i._id === itemId ? { ...i, checked: !checked } : i)) }));
          throw err;
        })
        .finally(() => {
          pending.current -= 1;
          if (pending.current === 0) void mutate();
        });
      queues.current.set(itemId, next);
      return next;
    },
    [id, mutate, patchLocal]
  );

  /** Replace the cached list with a server response (add item / add recipes / bulk / complete ...). */
  const replace = useCallback((l: ShoppingListDTO) => mutate(withChecked(l), { revalidate: false }), [mutate]);

  const addItem = useCallback(async (body: AddItemBody) => (id ? replace(await shoppingApi.addItem(id, body)) : undefined), [id, replace]);

  const removeItem = useCallback(
    async (itemId: string) => {
      if (!id) return;
      const before = swr.data;
      await patchLocal((l) => ({ ...l, items: l.items.filter((i) => i._id !== itemId) }));
      try {
        await shoppingApi.deleteItem(id, itemId);
        void mutate();
      } catch (err) {
        if (before) await mutate(before, { revalidate: false });
        throw err;
      }
    },
    [id, mutate, patchLocal, swr.data]
  );

  const editItem = useCallback(
    async (itemId: string, body: { notes?: string | null; quantity?: number; storeIngredient?: string | null }) => {
      if (!id) return;
      await shoppingApi.patchItem(id, itemId, body);
      await mutate(); // quantity edits change packs, price and totals: take the server's numbers
    },
    [id, mutate]
  );

  const bulk = useCallback(
    async (body: { op: 'check' | 'uncheck'; itemIds?: string[]; aisle?: string; all?: boolean }) => {
      if (!id) return;
      const before = swr.data;
      await patchLocal((l) => ({
        ...l,
        items: l.items.map((i) =>
          i.inPantry ? i : body.all || (body.aisle !== undefined && i.aisle === body.aisle) || body.itemIds?.includes(i._id) ? { ...i, checked: body.op === 'check' } : i
        ),
      }));
      try {
        replace(await shoppingApi.bulk(id, body));
      } catch (err) {
        if (before) await mutate(before, { revalidate: false });
        throw err;
      }
    },
    [id, mutate, patchLocal, replace, swr.data]
  );

  const patchList = useCallback(
    async (body: Parameters<typeof shoppingApi.patch>[1]) => (id ? replace(await shoppingApi.patch(id, body)) : undefined),
    [id, replace]
  );

  return { ...swr, list: list ? withChecked(list) : undefined, setChecked, addItem, removeItem, editItem, bulk, patchList, replace };
}
