'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Modal, Select, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { useDebounce } from '@/hooks/useDebounce';
import { pantryApi } from '../client';
import { PANTRY_LOCATIONS, PANTRY_UNITS } from '../data/constants';
import { refreshPantry } from '../hooks/usePantry';
import { istDateString } from '../lib/freshness';
import type { Loc, PantryItemDTO, PantryUnit, Prediction } from '../types';

interface Props {
  /** undefined = add a new item */
  item?: PantryItemDTO;
  onClose: () => void;
}

const asIst = (ymd: string) => new Date(`${ymd}T12:00:00+05:30`).toISOString();

/** Add or edit one item. In add mode the expiry date is predicted live from the name, location and opened state. */
export default function ItemFormModal({ item, onClose }: Props) {
  const toast = useToast();
  const editing = !!item;
  const [name, setName] = useState(item?.name ?? '');
  const [quantity, setQuantity] = useState(item ? String(item.quantity) : '1');
  const [unit, setUnit] = useState<PantryUnit>(item?.unit ?? 'piece');
  const [location, setLocation] = useState<Loc>(item?.location ?? 'pantry');
  const [locationTouched, setLocationTouched] = useState(editing);
  const [opened, setOpened] = useState(item?.opened ?? false);
  const [expires, setExpires] = useState(item ? istDateString(new Date(item.expiresAt)) : '');
  const [price, setPrice] = useState(item?.price != null ? String(item.price) : '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);

  const debounced = useDebounce(name.trim(), 400);
  useEffect(() => {
    if (editing || debounced.length < 2) {
      setPrediction(null);
      return;
    }
    let cancelled = false;
    pantryApi
      .predict({ name: debounced, location: locationTouched ? location : undefined, opened })
      .then((p) => {
        if (cancelled) return;
        setPrediction(p);
        if (!locationTouched) setLocation(p.location);
      })
      .catch(() => !cancelled && setPrediction(null));
    return () => {
      cancelled = true;
    };
  }, [debounced, location, locationTouched, opened, editing]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      const q = Number(quantity);
      const p = price.trim() === '' ? undefined : Number(price);
      if (item) {
        const patch: Parameters<typeof pantryApi.update>[1] = {};
        if (name.trim() !== item.name) patch.name = name.trim();
        if (q !== item.quantity) patch.quantity = q;
        if (unit !== item.unit) patch.unit = unit;
        if (location !== item.location) patch.location = location;
        if (opened !== item.opened) patch.opened = opened;
        if (expires && expires !== istDateString(new Date(item.expiresAt))) patch.expiresAt = asIst(expires);
        if ((p ?? null) !== (item.price ?? null)) patch.price = p ?? null;
        if ((notes.trim() || null) !== (item.notes ?? null)) patch.notes = notes.trim() || null;
        if (Object.keys(patch).length === 0) return onClose();
        await pantryApi.update(item._id, patch);
        toast.success('Item updated');
      } else {
        await pantryApi.create([
          {
            name: name.trim(),
            quantity: q,
            unit,
            location,
            opened,
            ...(expires ? { expiresAt: asIst(expires) } : {}),
            ...(p !== undefined ? { price: p } : {}),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            source: 'manual',
          },
        ]);
        toast.success(`${name.trim()} added`);
      }
      await refreshPantry();
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
        setErrors(err.errors ?? {});
      } else setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (key: string) => errors[key]?.[0] ?? errors[`items.0.${key}`]?.[0];

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit item' : 'Add an item'} size="lg">
      <form onSubmit={submit} className="mt-4 space-y-4">
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus error={fieldError('name')} placeholder="e.g. Paneer" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Input label="Amount" type="number" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} required error={fieldError('quantity')} />
          <Select label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as PantryUnit)} options={PANTRY_UNITS.map((u) => ({ value: u, label: u }))} />
          <div className="col-span-2 sm:col-span-1">
            <Select
              label="Kept in"
              value={location}
              onChange={(e) => {
                setLocation(e.target.value as Loc);
                setLocationTouched(true);
              }}
              options={PANTRY_LOCATIONS.map((l) => ({ value: l, label: l[0].toUpperCase() + l.slice(1) }))}
            />
          </div>
        </div>
        <div>
          <Input
            label="Expires on"
            type="date"
            value={expires}
            onChange={(e) => setExpires(e.target.value)}
            hint={
              !editing && prediction && !expires
                ? `Leave empty to use our estimate: ${istDateString(new Date(prediction.expiresAt))} (${prediction.confidence} confidence, based on ${prediction.basis === 'food' ? 'this food' : prediction.basis === 'category' ? 'its food group' : prediction.basis === 'cooked' ? 'cooked leftovers' : 'a general guess'}).`
                : 'Leave empty and we will estimate it from typical shelf life.'
            }
            error={fieldError('expiresAt')}
          />
          {!editing && prediction?.storageTip && !expires && <p className="mt-1 text-xs text-savora-brown-500">Tip: {prediction.storageTip}</p>}
        </div>
        <label className="flex items-center gap-2 text-sm text-savora-brown-600">
          <input type="checkbox" checked={opened} onChange={(e) => setOpened(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
          Already opened (shortens the estimate)
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Price paid (₹, optional)" type="number" min={0} step="any" value={price} onChange={(e) => setPrice(e.target.value)} error={fieldError('price')} />
          <Input label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={!name.trim() || !(Number(quantity) > 0)}>
            {editing ? 'Save changes' : 'Add to pantry'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
