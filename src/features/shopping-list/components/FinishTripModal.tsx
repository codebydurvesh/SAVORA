'use client';

import { PackageCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Modal, Select, useToast } from '@/components/ui';
import { bestStorageLocation, getFoodById, getShelfLifeDays } from '@/lib/food';
import { formatCurrency } from '@/lib/utils';
import { shoppingApi } from '../client';
import { formatQuantity } from '../lib/units';
import type { ShoppingListDTO, StorageLocation } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  list: ShoppingListDTO;
  onDone: (list: ShoppingListDTO) => void;
}

const FALLBACK_DAYS: Record<StorageLocation, number> = { pantry: 60, fridge: 7, freezer: 90 };
const LOCATIONS = [
  { value: 'pantry', label: 'Pantry' },
  { value: 'fridge', label: 'Fridge' },
  { value: 'freezer', label: 'Freezer' },
];

/** Finish the trip: optionally move what you bought into the pantry (with predicted expiry) and log the real total. */
export default function FinishTripModal({ open, onClose, list, onDone }: Props) {
  const toast = useToast();
  const toMove = useMemo(() => list.items.filter((i) => i.checked && !i.inPantry && !i.unquantified && !i.movedToPantry), [list.items]);
  const notBought = list.items.filter((i) => !i.checked && !i.inPantry).length;
  const [move, setMove] = useState(true);
  const [actual, setActual] = useState('');
  const [locations, setLocations] = useState<Record<string, StorageLocation>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moved, setMoved] = useState<number | null>(null);

  const latest = useRef({ toMove, actualTotal: list.actualTotal });
  latest.current = { toMove, actualTotal: list.actualTotal };

  // Reset only when the dialog opens (the list changes underneath us once the trip is finished).
  useEffect(() => {
    if (!open) return;
    const { toMove: items, actualTotal } = latest.current;
    setMoved(null);
    setError(null);
    setActual(actualTotal ? String(actualTotal) : '');
    setLocations(Object.fromEntries(items.map((i) => [i._id, bestStorageLocation(i.foodId ? getFoodById(i.foodId) : null)])));
  }, [open]);

  const expiryDays = (foodId: string | undefined, loc: StorageLocation) => getShelfLifeDays(foodId ? getFoodById(foodId) : null, loc) ?? FALLBACK_DAYS[loc];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await shoppingApi.complete(list._id, {
        moveToPantry: move && toMove.length > 0,
        actualTotal: Number(actual) > 0 ? Number(actual) : undefined,
        locations,
      });
      setMoved(res.moved);
      onDone(res.list);
      toast.success('Trip finished', res.moved ? `${res.moved} item${res.moved === 1 ? '' : 's'} added to your pantry.` : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not finish the trip');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Finish shopping trip" description={`${list.totals.checkedCount} of ${list.totals.itemCount} items bought${notBought ? ` · ${notBought} left on the list` : ''}.`} size="lg">
      {moved !== null ? (
        <div className="py-6 text-center">
          <PackageCheck className="mx-auto mb-3 h-12 w-12 text-savora-green-500" aria-hidden />
          <p className="text-lg font-semibold text-savora-brown-800">{moved ? `${moved} item${moved === 1 ? '' : 's'} added to your pantry` : 'Trip finished'}</p>
          <div className="mt-5 flex justify-center gap-3">
            {moved > 0 && <Button href="/pantry">Open pantry</Button>}
            <Button variant="secondary" onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : (
        <>
          <label className="mb-3 flex items-center gap-2 text-sm font-medium text-savora-brown-700">
            <input type="checkbox" checked={move} disabled={toMove.length === 0} onChange={(e) => setMove(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
            Move purchased items to my pantry ({toMove.length})
          </label>
          {toMove.length === 0 && <p className="mb-3 text-sm text-savora-brown-500">Tick items off as you shop and they can be added to your pantry here.</p>}
          {move && toMove.length > 0 && (
            <ul className="mb-4 max-h-64 space-y-2 overflow-auto pr-1">
              {toMove.map((i) => {
                const loc = locations[i._id] ?? 'pantry';
                return (
                  <li key={i._id} className="flex flex-wrap items-center gap-3 rounded-xl bg-savora-beige-50 px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-savora-brown-800">{i.name}</span>
                      <span className="text-xs text-savora-brown-500">
                        {formatQuantity(i.pack?.bought ?? i.quantity, i.unit)} · lasts about {expiryDays(i.foodId, loc)} days
                      </span>
                    </span>
                    <Select aria-label={`Where do you keep ${i.name}?`} options={LOCATIONS} value={loc} onChange={(e) => setLocations((l) => ({ ...l, [i._id]: e.target.value as StorageLocation }))} className="!w-32 !py-2 text-sm" />
                  </li>
                );
              })}
            </ul>
          )}
          <Input label="What did you actually pay? (optional)" type="number" min={0} inputMode="decimal" value={actual} onChange={(e) => setActual(e.target.value)} hint={`Estimate was ${formatCurrency(list.totals.estimatedCost)}`} />
          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="mt-5 flex items-center justify-between gap-3">
            <Link href="/pantry" className="text-sm text-savora-green-700 hover:underline">View pantry</Link>
            <div className="flex gap-3">
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button onClick={() => void submit()} loading={busy}>Finish trip</Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
