'use client';

import { AlertTriangle, ListChecks, PackageCheck, Sparkles, X } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Button, Card, EmptyState, Modal, PageHeader, Select, Spinner, useToast } from '@/components/ui';
import { useCart } from '@/contexts/CartContext';
import { useRequireAuth } from '@/hooks/useRequireAuth';
import { cn, formatCurrency } from '@/lib/utils';
import { listHref, shoppingApi } from '../client';
import { useShoppingList, useShoppingLists } from '../hooks/useShoppingList';
import { groupByAisle } from '../lib/aisles';
import type { ListStatus, ShoppingItemDTO, ShoppingListDTO, SuggestionDTO } from '../types';
import AddItemBar from './AddItemBar';
import AisleSection from './AisleSection';
import ExportMenu from './ExportMenu';
import FinishTripModal from './FinishTripModal';
import GenerateModal from './GenerateModal';
import InsightsCard from './InsightsCard';
import ListHeader from './ListHeader';
import ListSidebar from './ListSidebar';
import ListSkeleton from './ListSkeleton';
import PrintableList from './PrintableList';
import StoreCartCard from './StoreCartCard';
import SuggestionsCard from './SuggestionsCard';
import SummaryPanel from './SummaryPanel';

const msg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** The /shopping-list page: lists + history, aisle-grouped checklist, money summary, store, suggestions, export. */
export default function ShoppingListPage() {
  const auth = useRequireAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const cart = useCart();
  const { mutate: globalMutate } = useSWRConfig();

  const selectedId = params.get('list');
  const [status, setStatus] = useState<ListStatus>('active');
  const [shopMode, setShopMode] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generateTab, setGenerateTab] = useState<'meal_plan' | 'recipes'>('meal_plan');
  const [finishOpen, setFinishOpen] = useState(false);
  const [deleting, setDeleting] = useState<ShoppingListDTO | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState<string | null>(null);

  const lists = useShoppingLists(status, auth.ready);
  const L = useShoppingList(auth.ready ? selectedId : null);
  const { list } = L;
  const insights = useSWR(auth.ready ? 'shopping-insights' : null, shoppingApi.insights, { revalidateOnFocus: false });

  const select = useCallback(
    (id: string | null) => router.replace(id ? listHref(id) : pathname, { scroll: false }),
    [router, pathname]
  );
  const refreshLists = useCallback(() => globalMutate((key) => Array.isArray(key) && key[0] === 'shopping-lists'), [globalMutate]);

  // No list in the URL yet: open the most recent one.
  useEffect(() => {
    if (auth.ready && !selectedId && lists.data?.length) select(lists.data[0]._id);
  }, [auth.ready, selectedId, lists.data, select]);

  // A deep link may point at a finished / archived list: show the matching tab once.
  const tabSynced = useRef<string | null>(null);
  useEffect(() => {
    if (list && tabSynced.current !== list._id) {
      tabSynced.current = list._id;
      setStatus(list.status);
    }
  }, [list]);

  const cartIds = useMemo(() => new Set(cart.items.map((i) => i._id)), [cart.items]);
  const groups = useMemo(() => (list ? groupByAisle(list.items) : []), [list]);

  const open = async (l: ShoppingListDTO) => {
    await globalMutate(['shopping-list', l._id], l, { revalidate: false });
    await refreshLists();
    select(l._id);
  };

  const onToggle = (item: ShoppingItemDTO) => {
    L.setChecked(item._id, !item.checked).catch((e) => toast.error('Could not save that tick', msg(e, 'Check your connection and try again.')));
  };

  const run = async (fn: () => Promise<unknown>, fail: string) => {
    try {
      await fn();
    } catch (e) {
      toast.error(fail, msg(e, 'Please try again.'));
      throw e;
    }
  };

  // ---- guards ----------------------------------------------------------------------------------
  if (auth.loading || !auth.user) return auth.loading ? <ListSkeleton /> : <div className="py-24"><Spinner size="lg" label="Redirecting to sign in" /></div>;

  const initialLoading = !lists.data && lists.isLoading;
  const noLists = !!lists.data && lists.data.length === 0 && status === 'active' && !selectedId;

  const openGenerate = (tab: 'meal_plan' | 'recipes') => {
    setGenerateTab(tab);
    setGenerateOpen(true);
  };

  const warnings = list?.generation?.warnings ?? [];
  const showWarnings = !!list && warnings.length > 0 && dismissedWarnings !== list._id;

  return (
    <div className="mx-auto max-w-7xl px-4 pb-28 pt-8 sm:px-6 lg:px-8 lg:pb-8">
      <PageHeader
        title="Shopping List"
        description="Turn a meal plan or recipes into a smart list: merged quantities, pantry subtracted, pack sizes, prices and store-walk order."
        actions={
          <Button onClick={() => openGenerate('meal_plan')} leftIcon={<Sparkles className="h-4 w-4" />}>
            Generate
          </Button>
        }
      />

      {initialLoading ? (
        <ListSkeleton />
      ) : lists.error && !lists.data ? (
        <EmptyState icon={ListChecks} title="Could not load your shopping lists" description="Something went wrong on our side." action={<Button onClick={() => void lists.mutate()}>Try again</Button>} />
      ) : noLists ? (
        <Card className="mx-auto max-w-2xl">
          <EmptyState
            icon={ListChecks}
            title="No shopping lists yet"
            description="Generate your first list from this week's meal plan or a few recipes. We merge duplicates, skip what is in your pantry and group everything by aisle."
            action={
              <div className="flex flex-wrap justify-center gap-3">
                <Button onClick={() => openGenerate('meal_plan')} leftIcon={<Sparkles className="h-4 w-4" />}>From my meal plan</Button>
                <Button variant="secondary" onClick={() => openGenerate('recipes')}>Pick recipes</Button>
              </div>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)_21rem]">
          {/* lists + history */}
          <aside className="hidden space-y-4 lg:block">
            <ListSidebar status={status} onStatus={setStatus} lists={lists.data} loading={lists.isLoading} error={!!lists.error} onRetry={() => void lists.mutate()} selectedId={selectedId} onSelect={select} onCreate={async (name) => { const l = await shoppingApi.create(name); await open(l); }} />
            <InsightsCard onAdd={list?.status === 'active' ? async (name) => { await L.addItem({ name, addedBy: 'user' }); } : undefined} />
          </aside>
          <div className="lg:hidden">
            <Select
              aria-label="Choose a shopping list"
              placeholder="Choose a list"
              value={selectedId ?? ''}
              onChange={(e) => e.target.value && select(e.target.value)}
              options={(lists.data ?? []).map((l) => ({ value: l._id, label: `${l.name} (${l.checkedCount}/${l.itemCount})` }))}
            />
          </div>

          {/* the list */}
          <main className="min-w-0 lg:col-start-2 lg:row-start-1">
            {!selectedId && <EmptyState icon={ListChecks} title="Choose a list" description="Pick one on the left, or generate a new one." />}
            {selectedId && L.isLoading && !list && <Card><Spinner size="lg" label="Loading list" className="py-16" /></Card>}
            {selectedId && L.error && !list && (
              <EmptyState icon={AlertTriangle} title="Could not open this list" description="It may have been deleted, or something went wrong." action={<div className="flex justify-center gap-3"><Button onClick={() => void L.mutate()}>Try again</Button><Button variant="secondary" onClick={() => select(null)}>Back to lists</Button></div>} />
            )}
            {list && (
              <Card className={cn(shopMode && 'ring-2 ring-savora-green-300')}>
                <ListHeader
                  list={list}
                  shopMode={shopMode}
                  onShopMode={setShopMode}
                  onRename={(name) => run(() => L.patchList({ name }).then(refreshLists), 'Could not rename the list')}
                  onArchiveToggle={() => run(async () => { await L.patchList({ status: list.status === 'archived' ? 'active' : 'archived' }); await refreshLists(); toast.success(list.status === 'archived' ? 'List restored' : 'List archived'); }, 'Could not update the list')}
                  onDuplicate={() => run(async () => { const copy = await shoppingApi.duplicate(list._id); toast.success('List duplicated'); await open(copy); }, 'Could not duplicate the list')}
                  onDelete={() => setDeleting(list)}
                />

                {showWarnings && (
                  <div role="status" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" aria-hidden /> Worth a look</span>
                      <button type="button" aria-label="Dismiss notes" onClick={() => setDismissedWarnings(list._id)}><X className="h-4 w-4" /></button>
                    </div>
                    <ul className="list-disc space-y-0.5 pl-5">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                  </div>
                )}

                {list.status === 'active' && <AddItemBar onAdd={(text) => run(() => L.addItem({ text }).then(() => undefined), 'Could not add that item')} />}

                {list.items.length === 0 ? (
                  <EmptyState icon={ListChecks} title="This list is empty" description="Type an item above, or add the ingredients of a recipe from its page." className="!py-8" action={<Button variant="secondary" onClick={() => openGenerate('recipes')}>Add from recipes</Button>} />
                ) : (
                  <div>
                    {groups.map((g) => (
                      <AisleSection
                        key={g.label}
                        group={g}
                        cartIds={cartIds}
                        shopMode={shopMode}
                        defaultOpen={g.kind === 'aisle'}
                        onToggle={onToggle}
                        onCheckAisle={(aisle, check) => void L.bulk({ op: check ? 'check' : 'uncheck', aisle }).catch((e) => toast.error('Could not update the aisle', msg(e, 'Please try again.')))}
                        onNotes={(item, notes) => run(() => L.editItem(item._id, { notes }), 'Could not save the note')}
                        onQuantity={(item, quantity) => run(() => L.editItem(item._id, { quantity }), 'Could not change the quantity')}
                        onDelete={(item) => void L.removeItem(item._id).catch((e) => toast.error('Could not remove the item', msg(e, 'Please try again.')))}
                      />
                    ))}
                  </div>
                )}
              </Card>
            )}
          </main>

          {/* money, store, suggestions */}
          {list && (
            <div className="space-y-6 lg:col-start-3 lg:row-start-1">
              <SummaryPanel list={list} calibration={insights.data?.accuracy} onSetBudget={(budget) => run(() => L.patchList({ budget }).then(refreshLists), 'Could not save the budget')} />
              <Card className="flex flex-wrap items-center gap-3 !p-4">
                <Button onClick={() => setFinishOpen(true)} disabled={list.status === 'archived'} leftIcon={<PackageCheck className="h-4 w-4" />}>
                  {list.status === 'completed' ? 'Review trip' : 'Finish trip'}
                </Button>
                <ExportMenu list={list} />
              </Card>
              {list.items.some((i) => !i.inPantry) && <StoreCartCard listId={list._id} version={`${list.updatedAt}:${list.items.length}`} />}
              {list.status === 'active' && (
                <SuggestionsCard
                  listId={list._id}
                  onAdd={async (s: SuggestionDTO) => {
                    await L.addItem({ name: s.name, addedBy: s.origin === 'ai' ? 'ai' : 'user' });
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* mobile summary bar */}
      {list && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-savora-beige-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden" aria-live="polite">
          <div className="min-w-0 flex-1">
            <p className="text-lg font-bold text-savora-brown-800">{formatCurrency(list.totals.estimatedCost)}</p>
            <p className="text-xs text-savora-brown-500">{list.totals.checkedCount}/{list.totals.itemCount} bought</p>
          </div>
          <Button size="sm" onClick={() => setFinishOpen(true)} leftIcon={<PackageCheck className="h-4 w-4" />}>Finish</Button>
        </div>
      )}

      <GenerateModal key={generateTab} open={generateOpen} initialTab={generateTab} onClose={() => setGenerateOpen(false)} onCreated={(l) => void open(l)} />
      {list && (
        <FinishTripModal
          open={finishOpen}
          onClose={() => setFinishOpen(false)}
          list={list}
          onDone={(l) => {
            void L.replace(l);
            void refreshLists();
          }}
        />
      )}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete this list?" description={deleting ? `"${deleting.name}" and its ${deleting.items.length} items will be removed for good.` : undefined} size="sm">
        <div className="mt-4 flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() =>
              void run(async () => {
                if (!deleting) return;
                await shoppingApi.remove(deleting._id);
                setDeleting(null);
                toast.success('List deleted');
                const remaining = (lists.data ?? []).filter((l) => l._id !== deleting._id);
                await refreshLists();
                select(remaining[0]?._id ?? null);
              }, 'Could not delete the list')
            }
          >
            Delete
          </Button>
        </div>
      </Modal>
      {list && <PrintableList list={list} />}
    </div>
  );
}
