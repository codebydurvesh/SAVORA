'use client';

import { CheckCircle2, CircleHelp, Sparkles, Wand2 } from 'lucide-react';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { AnalysisItem, ItemStatus } from '../types';

const STATUS: Record<ItemStatus, { label: string; variant: 'green' | 'amber' | 'violet' | 'red' | 'beige' }> = {
  matched: { label: 'Matched', variant: 'green' },
  estimated_qty: { label: 'Est. quantity', variant: 'amber' },
  ai: { label: 'AI estimate', variant: 'violet' },
  unknown: { label: 'No data', variant: 'red' },
  skipped: { label: 'Ignored', variant: 'beige' },
};

function StatusIcon({ status }: { status: ItemStatus }) {
  if (status === 'matched') return <CheckCircle2 className="h-4 w-4 text-savora-green-600" aria-hidden />;
  if (status === 'ai') return <Sparkles className="h-4 w-4 text-violet-600" aria-hidden />;
  if (status === 'estimated_qty') return <Wand2 className="h-4 w-4 text-amber-600" aria-hidden />;
  return <CircleHelp className="h-4 w-4 text-red-500" aria-hidden />;
}

/** Per-ingredient breakdown: grams, status chip, kcal and its share of the dish. */
export default function IngredientTable({ items, className }: { items: AnalysisItem[]; className?: string }) {
  const total = items.reduce((s, i) => s + (i.nutrients?.calories ?? 0), 0);
  if (items.length === 0) return null;
  return (
    <div className={cn('overflow-hidden rounded-xl border border-savora-beige-200', className)}>
      <table className="w-full text-sm">
        <caption className="sr-only">Ingredient breakdown</caption>
        <thead className="bg-savora-beige-50 text-left text-xs uppercase tracking-wide text-savora-brown-400">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Ingredient</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Weight</th>
            <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">Status</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">kcal</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-savora-beige-100">
          {items.map((it, i) => {
            const kcal = it.nutrients?.calories ?? 0;
            const share = total > 0 ? (kcal / total) * 100 : 0;
            const s = STATUS[it.status];
            return (
              <tr key={`${it.raw}-${i}`} className={cn(it.status === 'unknown' && 'bg-red-50/40')}>
                <td className="px-3 py-2">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0"><StatusIcon status={it.status} /></span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-savora-brown-800" title={it.raw}>{it.name}</p>
                      <p className="truncate text-xs text-savora-brown-400" title={it.raw}>{it.foodName && it.foodName.toLowerCase() !== it.name.toLowerCase() ? `${it.foodName} - ` : ''}{it.raw}</p>
                      <Badge variant={s.variant} className="mt-1 !px-2 !py-0 text-[11px] sm:hidden">{s.label}{it.confidence && it.status === 'ai' ? ` - ${it.confidence}` : ''}</Badge>
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-savora-brown-600">{it.grams !== null ? `${it.grams} g` : '-'}</td>
                <td className="hidden px-3 py-2 sm:table-cell">
                  <Badge variant={s.variant} className="!px-2 !py-0.5">{s.label}{it.confidence && it.status === 'ai' ? ` - ${it.confidence}` : ''}</Badge>
                  {it.note && it.status !== 'matched' && <p className="mt-0.5 text-[11px] text-savora-brown-400">{it.note}</p>}
                </td>
                <td className="px-3 py-2 text-right">
                  {it.nutrients ? (
                    <div className="flex flex-col items-end gap-1">
                      <span className="tabular-nums text-savora-brown-800">{Math.round(kcal)}</span>
                      <span className="block h-1.5 w-14 overflow-hidden rounded-full bg-savora-beige-100" aria-hidden>
                        <span className="block h-full rounded-full bg-savora-green-400" style={{ width: `${Math.min(100, share)}%` }} />
                      </span>
                    </div>
                  ) : (
                    <span className="text-savora-brown-300">-</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
