'use client';

import { PiggyBank, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card } from '@/components/ui';
import { cn, formatCurrency } from '@/lib/utils';
import { aisleRank } from '../lib/aisles';
import { budgetStatus, costPerServing, paretoDrivers } from '../lib/budget';
import type { ShoppingListDTO } from '../types';

interface Props {
  list: ShoppingListDTO;
  onSetBudget: (budget: number | null) => Promise<void>;
  /** from the user's finished trips: estimate x factor ~ what they really pay */
  calibration?: { factor: number; n: number };
}

const STATE_STYLE = { none: '', under: 'bg-savora-green-500', near: 'bg-amber-500', over: 'bg-red-500' } as const;

/** Money panel: estimate, budget meter, per-serving cost, pantry savings, cost-by-aisle chart. */
export default function SummaryPanel({ list, onSetBudget, calibration }: Props) {
  const t = list.totals;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(list.budget ?? ''));
  const [saving, setSaving] = useState(false);
  const bud = budgetStatus(t.estimatedCost, list.budget);
  const servings = list.servings.reduce((s, x) => s + x.servings, 0);
  const progress = t.itemCount ? Math.round((t.checkedCount / t.itemCount) * 100) : 0;

  const byAisle = useMemo(() => {
    const map = new Map<string, number>();
    for (const i of list.items) if (!i.inPantry && i.estimatedCost > 0) map.set(i.aisle, (map.get(i.aisle) ?? 0) + i.estimatedCost);
    return [...map.entries()].sort((a, b) => aisleRank(a[0]) - aisleRank(b[0])).map(([aisle, cost]) => ({ aisle, cost: Math.round(cost) }));
  }, [list.items]);
  const drivers = useMemo(() => paretoDrivers(list.items.filter((i) => !i.inPantry)), [list.items]);

  const saveBudget = async () => {
    const n = Number(draft);
    setSaving(true);
    try {
      await onSetBudget(draft.trim() === '' || !(n > 0) ? null : n);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-5">
      <div aria-live="polite">
        <p className="text-sm text-savora-brown-500">Shopping list estimate</p>
        <p className="text-4xl font-bold text-savora-brown-800">{formatCurrency(t.estimatedCost)}</p>
        {servings > 0 && t.estimatedCost > 0 && (
          <p className="text-sm text-savora-brown-500">about {formatCurrency(costPerServing(t.estimatedCost, servings))} per serving ({servings} servings)</p>
        )}
        {calibration && calibration.n >= 3 && Math.abs(calibration.factor - 1) >= 0.05 && t.estimatedCost > 0 && (
          <p className="text-xs text-savora-brown-400">You usually pay about {formatCurrency(t.estimatedCost * calibration.factor)} (based on your last {calibration.n} trips)</p>
        )}
        {t.unpricedCount > 0 && <p className="mt-1 text-xs text-amber-700">+ {t.unpricedCount} item{t.unpricedCount === 1 ? '' : 's'} without a price</p>}
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between text-sm">
          <span className="text-savora-brown-600">
            {t.checkedCount} of {t.itemCount} bought
          </span>
          <span className="text-savora-brown-400">{progress}%</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-savora-beige-200" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Shopping progress">
          <div className="h-full rounded-full bg-savora-green-500 transition-all" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between text-sm">
          <span className="flex items-center gap-1.5 text-savora-brown-600">
            <Wallet className="h-4 w-4" aria-hidden /> Budget
          </span>
          {!editing && (
            <button type="button" onClick={() => setEditing(true)} className="text-xs font-medium text-savora-green-700 hover:underline">
              {list.budget ? 'Change' : 'Set a budget'}
            </button>
          )}
        </div>
        {editing ? (
          <div className="flex gap-2">
            <input type="number" min={0} inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Budget in rupees" className="input !py-2" placeholder="e.g. 1500" />
            <Button size="sm" onClick={saveBudget} loading={saving}>
              Save
            </Button>
          </div>
        ) : list.budget ? (
          <>
            <div className="h-2.5 overflow-hidden rounded-full bg-savora-beige-200" role="progressbar" aria-valuenow={Math.round(Math.min(bud.used, 1) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
              <div className={cn('h-full rounded-full transition-all', STATE_STYLE[bud.state])} style={{ width: `${Math.min(100, Math.round(bud.used * 100))}%` }} />
            </div>
            <p className={cn('mt-1 text-sm', bud.state === 'over' ? 'font-medium text-red-600' : 'text-savora-brown-500')}>
              {bud.state === 'over' ? `${formatCurrency(-bud.remaining)} over your ${formatCurrency(bud.budget)} budget` : `${formatCurrency(bud.remaining)} left of ${formatCurrency(bud.budget)}`}
            </p>
            {bud.state === 'over' && drivers.items.length > 0 && (
              <p className="mt-1 text-xs text-savora-brown-500">
                Biggest spends: {drivers.items.slice(0, 3).map((i) => `${i.name} (${formatCurrency(i.estimatedCost)})`).join(', ')}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-savora-brown-400">No budget set.</p>
        )}
      </div>

      {(t.pantrySavings > 0 || t.wasteCost > 0) && (
        <ul className="space-y-1.5 text-sm">
          {t.pantrySavings > 0 && (
            <li className="flex items-center gap-2 text-savora-green-700">
              <PiggyBank className="h-4 w-4" aria-hidden /> Your pantry saved you {formatCurrency(t.pantrySavings)}
            </li>
          )}
          {t.wasteCost > 0 && t.wasteCost > t.estimatedCost * 0.15 && (
            <li className="text-savora-brown-500">
              {formatCurrency(t.wasteCost)} of what you buy is pack leftover - it goes to your pantry when you finish the trip.
            </li>
          )}
        </ul>
      )}

      {byAisle.length > 1 && (
        <div>
          <p className="mb-2 text-sm font-medium text-savora-brown-600">Cost by aisle</p>
          <div className="h-44" role="img" aria-label={`Cost by aisle: ${byAisle.map((a) => `${a.aisle} ${formatCurrency(a.cost)}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byAisle} layout="vertical" margin={{ left: 8, right: 12, top: 4, bottom: 4 }}>
                <CartesianGrid horizontal={false} stroke="#e6ddd0" />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#8f7456' }} tickFormatter={(v: number) => `₹${v}`} />
                <YAxis type="category" dataKey="aisle" width={92} tick={{ fontSize: 11, fill: '#735c46' }} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} cursor={{ fill: '#f3ece1' }} />
                <Bar dataKey="cost" fill="#5c7f5c" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Card>
  );
}
