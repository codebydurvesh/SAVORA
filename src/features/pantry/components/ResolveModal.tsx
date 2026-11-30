'use client';

import { useState } from 'react';
import { Button, Modal, Select, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { pantryApi } from '../client';
import { WASTE_REASONS } from '../data/constants';
import { refreshPantry } from '../hooks/usePantry';
import type { Outcome, PantryItemDTO, WasteReason } from '../types';

const OUTCOMES: { id: Outcome; label: string }[] = [
  { id: 'consumed', label: 'Used it' },
  { id: 'wasted', label: 'Wasted' },
  { id: 'donated', label: 'Donated' },
];

interface Props {
  item: PantryItemDTO;
  initial: Outcome;
  onClose: () => void;
}

/** Consume / waste / donate all or part of an item. A partial amount splits the item; wasting asks for a reason. */
export default function ResolveModal({ item, initial, onClose }: Props) {
  const toast = useToast();
  const [outcome, setOutcome] = useState<Outcome>(initial);
  const [quantity, setQuantity] = useState(item.quantity);
  const [reason, setReason] = useState<WasteReason | ''>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const max = item.quantity;
  const step = item.unit === 'g' || item.unit === 'ml' ? Math.max(1, Math.round(max / 50)) : 1;
  const valid = quantity > 0 && quantity <= max + 1e-9 && (outcome !== 'wasted' || reason !== '');

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await pantryApi.resolve(item._id, {
        outcome,
        ...(quantity < max ? { quantity } : {}),
        ...(outcome === 'wasted' ? { reason: reason as WasteReason } : {}),
      });
      const rupees = Math.round(res.impact.valueInr);
      if (outcome === 'consumed') toast.success(res.impact.rescued ? `Rescued about ₹${rupees} of food` : 'Marked as used');
      else if (outcome === 'donated') toast.success('Thank you for sharing', `About ${Math.round(res.impact.co2Kg * 10) / 10} kg CO2e kept out of the bin`);
      else toast.success('Logged. Your Insights tab will show how to waste less.');
      await refreshPantry();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={item.name} description={`You have ${item.qtyLabel}. What happened to it?`}>
      <div role="radiogroup" aria-label="Outcome" className="mb-5 flex gap-1 rounded-xl bg-savora-beige-100 p-1">
        {OUTCOMES.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={outcome === o.id}
            onClick={() => setOutcome(o.id)}
            className={cn('flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors', outcome === o.id ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500')}
          >
            {o.label}
          </button>
        ))}
      </div>

      <label className="label" htmlFor="resolve-qty">
        How much? <span className="font-normal text-savora-brown-400">(a part splits the item)</span>
      </label>
      <div className="mb-5 flex items-center gap-3">
        <input id="resolve-range" aria-label="Amount slider" type="range" min={0} max={max} step={step} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="w-full accent-savora-green-500" />
        <input id="resolve-qty" type="number" min={0} max={max} step="any" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="input !w-28 !px-3 !py-2" />
        <span className="text-sm text-savora-brown-500">{item.unit}</span>
      </div>

      {outcome === 'wasted' && (
        <div className="mb-5">
          <Select
            label="Why was it wasted?"
            value={reason}
            placeholder="Choose a reason"
            onChange={(e) => setReason(e.target.value as WasteReason)}
            options={WASTE_REASONS.map((r) => ({ value: r.id, label: r.label }))}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="mb-4 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} loading={saving} disabled={!valid}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
