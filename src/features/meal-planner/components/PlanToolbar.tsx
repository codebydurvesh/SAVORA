'use client';

import { Archive, Pencil, ShoppingCart, Star, Trash2 } from 'lucide-react';
import { AiBadge, Badge, Button } from '@/components/ui';
import { shortDate } from '../lib/format';
import type { PlanSummary, PlanView } from '../types';

interface Props {
  plans: PlanSummary[];
  plan: PlanView | null;
  onSelect: (id: string) => void;
  onActivate: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onRename: () => void;
  onExport: () => void;
  busy: boolean;
  exporting: boolean;
}

/** Saved-plans switcher + plan actions (activate, archive, delete, rename, export to shopping list). */
export default function PlanToolbar({ plans, plan, onSelect, onActivate, onArchive, onDelete, onRename, onExport, busy, exporting }: Props) {
  return (
    <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between" data-testid="plan-toolbar">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor="mp-plan-select" className="sr-only">Saved plans</label>
        <select id="mp-plan-select" value={plan?._id ?? ''} onChange={(e) => e.target.value && onSelect(e.target.value)} className="input !w-auto min-w-[14rem] max-w-full !px-3 !py-2">
          {!plan && <option value="">No plan selected</option>}
          {plans.map((p) => (
            <option key={p._id} value={p._id}>
              {p.status === 'active' ? '* ' : p.status === 'archived' ? '(archived) ' : ''}{p.name} - {shortDate(p.weekStart)}
            </option>
          ))}
        </select>
        {plan && (
          <>
            {plan.status === 'active' && <Badge variant="green"><Star className="h-3 w-3" aria-hidden /> Active plan</Badge>}
            {plan.status === 'archived' && <Badge variant="beige">Archived</Badge>}
            {plan.generatedBy === 'ai' ? <AiBadge /> : plan.generatedBy === 'optimizer' ? <Badge variant="green">Smart rules</Badge> : <Badge variant="beige">Manual</Badge>}
          </>
        )}
      </div>
      {plan?._id && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={onRename} disabled={busy} leftIcon={<Pencil className="h-4 w-4" />}>Rename</Button>
          {plan.status !== 'active' && <Button size="sm" variant="secondary" onClick={onActivate} disabled={busy} leftIcon={<Star className="h-4 w-4" />}>Set active</Button>}
          {plan.status !== 'archived' && <Button size="sm" variant="ghost" onClick={onArchive} disabled={busy} leftIcon={<Archive className="h-4 w-4" />}>Archive</Button>}
          <Button size="sm" variant="ghost" onClick={onDelete} disabled={busy} leftIcon={<Trash2 className="h-4 w-4" />}>Delete</Button>
          <Button size="sm" onClick={onExport} loading={exporting} disabled={busy} leftIcon={<ShoppingCart className="h-4 w-4" />} data-testid="export-btn">
            Export to shopping list
          </Button>
        </div>
      )}
    </div>
  );
}
