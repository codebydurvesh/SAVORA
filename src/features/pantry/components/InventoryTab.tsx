'use client';

import { AlertTriangle, Check, MoreHorizontal, Plus, Refrigerator, Search, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Button, Card, EmptyState, Select, Spinner, StatCard, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { formatCurrency } from '@/lib/utils';
import { pantryApi } from '../client';
import { CATEGORY_LABELS, PANTRY_LOCATIONS, TIERS, type Tier } from '../data/constants';
import { refreshPantry } from '../hooks/usePantry';
import { describeExpiry } from '../lib/freshness';
import type { Outcome, PantryItemDTO } from '../types';
import ExpiryBanner from './ExpiryBanner';
import { CategoryIcon, FreshnessBar, TierBadge } from './FreshnessBar';
import ItemFormModal from './ItemFormModal';
import QuickAdd from './QuickAdd';
import ResolveModal from './ResolveModal';

interface Props {
  items: PantryItemDTO[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  onUseItUp: () => void;
  onChef: () => void;
}

const GROUPS: { tier: Tier; title: string }[] = [
  { tier: 'expired', title: 'Past the date: check or discard' },
  { tier: 'critical', title: 'Use today or tomorrow' },
  { tier: 'soon', title: 'Within 3 days' },
  { tier: 'watch', title: 'This week' },
  { tier: 'fresh', title: 'Plenty of time' },
];

export default function InventoryTab({ items, loading, error, onRetry, onUseItUp, onChef }: Props) {
  const [location, setLocation] = useState<'all' | (typeof PANTRY_LOCATIONS)[number]>('all');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<{ item?: PantryItemDTO } | null>(null);
  const [resolve, setResolve] = useState<{ item: PantryItemDTO; outcome: Outcome } | null>(null);

  const list = useMemo(() => items ?? [], [items]);
  const stats = useMemo(() => {
    const live = list.filter((i) => i.daysLeft >= 0);
    return {
      active: list.length,
      soon: list.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 3).length,
      expired: list.filter((i) => i.daysLeft < 0).length,
      value: Math.round(live.reduce((s, i) => s + i.valueInr, 0)),
    };
  }, [list]);

  const categories = useMemo(() => [...new Set(list.map((i) => i.category))].sort(), [list]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter(
      (i) => (location === 'all' || i.location === location) && (!category || i.category === category) && (!q || i.name.toLowerCase().includes(q))
    );
  }, [list, location, category, search]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: list.length };
    for (const i of list) c[i.location] = (c[i.location] ?? 0) + 1;
    return c;
  }, [list]);

  return (
    <div>
      <ExpiryBanner items={list} onUseItUp={onUseItUp} onChef={onChef} />

      <div className="mb-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Items in stock" value={stats.active} icon={Refrigerator} />
        <StatCard label="Expiring in 3 days" value={stats.soon} icon={AlertTriangle} iconClassName="bg-amber-50 text-amber-600" />
        <StatCard label="Past the date" value={stats.expired} icon={AlertTriangle} iconClassName="bg-red-50 text-red-600" />
        <StatCard label="Stock value" value={formatCurrency(stats.value)} icon={Wallet} iconClassName="bg-savora-beige-100 text-savora-brown-600" hint="estimate" />
      </div>

      <QuickAdd />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Storage location" className="flex gap-1 overflow-x-auto rounded-xl bg-savora-beige-100 p-1 scrollbar-hide">
          {(['all', ...PANTRY_LOCATIONS] as const).map((l) => (
            <button
              key={l}
              role="tab"
              type="button"
              aria-selected={location === l}
              onClick={() => setLocation(l)}
              className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${location === l ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500 hover:text-savora-brown-700'}`}
            >
              {l === 'all' ? 'All' : l[0].toUpperCase() + l.slice(1)} <span className="text-xs opacity-60">{counts[l] ?? 0}</span>
            </button>
          ))}
        </div>
        <Button onClick={() => setForm({})} leftIcon={<Plus className="h-4 w-4" />}>
          Add item
        </Button>
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-[1fr_14rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-savora-brown-400" aria-hidden />
          <input className="input pl-11" aria-label="Search your pantry" placeholder="Search your pantry" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={60} />
        </div>
        <Select
          aria-label="Category"
          value={category}
          placeholder="All categories"
          onChange={(e) => setCategory(e.target.value)}
          options={categories.map((c) => ({ value: c, label: CATEGORY_LABELS[c as keyof typeof CATEGORY_LABELS] ?? c }))}
        />
      </div>

      {loading && !items ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading your pantry">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-savora-beige-100" />
          ))}
          <Spinner className="pt-2" />
        </div>
      ) : error && !items ? (
        <EmptyState icon={AlertTriangle} title="We could not load your pantry" description="Check your connection and try again." action={<Button onClick={onRetry}>Try again</Button>} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={Refrigerator}
          title="Your pantry is empty"
          description='Type what you bought in the Quick add box above (try "2 kg rice, 6 eggs, a bunch of spinach") or add items one by one.'
          action={<Button onClick={() => setForm({})}>Add your first item</Button>}
        />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Search} title="Nothing matches" description="Try a different search or clear the filters." action={<Button variant="outline" onClick={() => { setSearch(''); setCategory(''); setLocation('all'); }}>Clear filters</Button>} />
      ) : (
        <div className="space-y-8">
          {GROUPS.map(({ tier, title }) => {
            const group = filtered.filter((i) => i.tier === tier);
            if (group.length === 0) return null;
            return (
              <section key={tier} aria-label={title}>
                <h3 className="mb-3 flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: TIERS[tier].color }} aria-hidden />
                  {title}
                  <Badge variant="beige">{group.length}</Badge>
                </h3>
                <ul className="space-y-3">
                  {group.map((item) => (
                    <PantryRow key={item._id} item={item} onEdit={() => setForm({ item })} onResolve={(outcome) => setResolve({ item, outcome })} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {form && <ItemFormModal key={form.item?._id ?? 'new'} item={form.item} onClose={() => setForm(null)} />}
      {resolve && <ResolveModal key={resolve.item._id + resolve.outcome} item={resolve.item} initial={resolve.outcome} onClose={() => setResolve(null)} />}
    </div>
  );
}

function PantryRow({ item, onEdit, onResolve }: { item: PantryItemDTO; onEdit: () => void; onResolve: (o: Outcome) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setMenu(false);
    try {
      await fn();
      if (ok) toast.success(ok);
      await refreshPantry();
    } catch (err) {
      toast.error('That did not work', err instanceof ApiClientError ? err.message : undefined);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  const others = PANTRY_LOCATIONS.filter((l) => l !== item.location);
  return (
    <li>
      <Card className="relative flex flex-col gap-3 !p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-savora-beige-100 text-savora-brown-500">
            <CategoryIcon category={item.category} className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="truncate font-medium text-savora-brown-800" title={item.storageTip}>
                {item.name}
              </p>
              <span className="text-sm text-savora-brown-500">{item.qtyLabel}</span>
              {item.opened && <Badge variant="amber">Opened</Badge>}
              {item.cooked && <Badge variant="blue">Leftover</Badge>}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-savora-brown-500">
              <TierBadge tier={item.tier} label={describeExpiry(item.daysLeft)} />
              <span className="capitalize">{item.location}</span>
              <span title="Estimated from typical shelf life. Check smell and appearance." className="cursor-help">
                {item.expirySource === 'manual' ? 'your date' : 'predicted'}
              </span>
            </div>
            <FreshnessBar score={item.freshness} tier={item.tier} className="mt-2 max-w-xs" />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
          <Button size="sm" disabled={busy} onClick={() => run(() => pantryApi.resolve(item._id, { outcome: 'consumed' }), `${item.name} marked as used`)} leftIcon={<Check className="h-4 w-4" />}>
            Used it
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onResolve('wasted')}>
            Wasted
          </Button>
          <div className="relative">
            <button type="button" aria-label={`More actions for ${item.name}`} aria-haspopup="menu" aria-expanded={menu} disabled={busy} onClick={() => setMenu((m) => !m)} className="rounded-lg p-2 text-savora-brown-500 hover:bg-savora-beige-100">
              <MoreHorizontal className="h-5 w-5" />
            </button>
            {menu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => { setMenu(false); setConfirmDelete(false); }} aria-hidden />
                <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-savora-beige-200 bg-white p-1 text-sm shadow-soft-lg">
                  <MenuItem onClick={() => { setMenu(false); onResolve('consumed'); }}>Used part of it…</MenuItem>
                  <MenuItem onClick={() => { setMenu(false); onResolve('donated'); }}>Donate…</MenuItem>
                  <MenuItem onClick={() => { setMenu(false); onEdit(); }}>Edit</MenuItem>
                  <MenuItem onClick={() => run(() => pantryApi.update(item._id, { opened: !item.opened }), item.opened ? 'Marked as sealed' : 'Marked as opened: date updated')}>
                    {item.opened ? 'Mark as sealed' : 'Mark as opened'}
                  </MenuItem>
                  {others.map((l) => (
                    <MenuItem key={l} onClick={() => run(() => pantryApi.update(item._id, { location: l }), `Moved to the ${l}: date updated`)}>
                      Move to the {l}
                    </MenuItem>
                  ))}
                  <MenuItem danger onClick={() => (confirmDelete ? void run(() => pantryApi.remove(item._id), 'Removed') : setConfirmDelete(true))}>
                    {confirmDelete ? 'Click again to delete' : 'Delete (added by mistake)'}
                  </MenuItem>
                </div>
              </>
            )}
          </div>
        </div>
      </Card>
    </li>
  );
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className={`block w-full rounded-lg px-3 py-2 text-left hover:bg-savora-beige-100 ${danger ? 'text-red-600 hover:!bg-red-50' : 'text-savora-brown-700'}`}>
      {children}
    </button>
  );
}
