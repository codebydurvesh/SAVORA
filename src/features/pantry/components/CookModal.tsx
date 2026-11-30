'use client';

import { useEffect, useState } from 'react';
import { Button, Modal, Spinner, useToast } from '@/components/ui';
import { useDebounce } from '@/hooks/useDebounce';
import { ApiClientError } from '@/lib/client/api';
import { pantryApi } from '../client';
import { refreshPantry } from '../hooks/usePantry';
import { describeExpiry } from '../lib/freshness';
import type { CookResultDTO } from '../types';

interface Props {
  recipeId: string;
  title: string;
  defaultServings: number;
  onClose: () => void;
}

const unitLabel = (q: number, unit: string) => (unit === 'piece' ? `${q} pcs` : unit === 'pack' ? `${q} pack` : `${q} ${unit}`);

/** "I cooked this": preview what will be taken from the pantry (first-expiring first), then apply it. */
export default function CookModal({ recipeId, title, defaultServings, onClose }: Props) {
  const toast = useToast();
  const [servings, setServings] = useState(Math.max(1, defaultServings));
  const debounced = useDebounce(servings, 250);
  const [plan, setPlan] = useState<CookResultDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPlan(null);
    setError(null);
    pantryApi
      .cook(recipeId, { servings: debounced, dryRun: true })
      .then((p) => !cancelled && setPlan(p))
      .catch((e) => !cancelled && setError(e instanceof ApiClientError ? e.message : 'Could not work that out.'));
    return () => {
      cancelled = true;
    };
  }, [recipeId, debounced]);

  const confirm = async () => {
    setSaving(true);
    try {
      const res = await pantryApi.cook(recipeId, { servings, dryRun: false });
      const rescued = res.applied.filter((a) => a.rescued).length;
      toast.success('Pantry updated', rescued ? `${rescued} expiring ${rescued === 1 ? 'item' : 'items'} rescued. Nice cooking!` : 'Enjoy your meal!');
      await refreshPantry();
      onClose();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="I cooked this" description={`${title}: here is what we will take out of your pantry.`} size="lg">
      <div className="mb-4 flex items-center gap-3">
        <label htmlFor="cook-servings" className="text-sm font-medium text-savora-brown-600">
          Servings cooked
        </label>
        <input id="cook-servings" type="number" min={1} max={24} value={servings} onChange={(e) => setServings(Math.max(1, Math.min(24, Number(e.target.value) || 1)))} className="input !w-24 !px-3 !py-2" />
      </div>
      {error ? (
        <p role="alert" className="mb-4 text-sm text-red-600">
          {error}
        </p>
      ) : !plan ? (
        <Spinner className="py-8" />
      ) : (
        <div aria-live="polite">
          {plan.deductions.length === 0 ? (
            <p className="mb-4 rounded-xl bg-savora-beige-100 p-4 text-sm text-savora-brown-600">Nothing in your pantry matches this recipe with a known amount, so there is nothing to deduct.</p>
          ) : (
            <ul className="mb-4 divide-y divide-savora-beige-200 rounded-xl border border-savora-beige-200">
              {plan.deductions.map((d, i) => (
                <li key={`${d.itemId}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="text-savora-brown-700">
                    <strong className="font-medium">−{unitLabel(d.quantity, d.unit)}</strong> {d.itemName}
                    {d.full && <span className="ml-2 text-xs text-savora-brown-400">(uses it up)</span>}
                  </span>
                  <span className="shrink-0 text-xs text-savora-brown-500">{describeExpiry(d.daysLeft).toLowerCase()}</span>
                </li>
              ))}
            </ul>
          )}
          {plan.skipped.length > 0 && <p className="mb-2 text-xs text-savora-brown-500">Not deducted (no amount to go on): {plan.skipped.map((s) => s.ingredient).join(', ')}.</p>}
          {plan.missing.length > 0 && <p className="mb-2 text-xs text-savora-brown-500">You were short of: {plan.missing.map((m) => m.ingredient).join(', ')}.</p>}
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={confirm} loading={saving} disabled={!plan || plan.deductions.length === 0}>
          Update my pantry
        </Button>
      </div>
    </Modal>
  );
}
