'use client';

import { ListOrdered, ShoppingCart, TrendingUp, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Badge, Card, EmptyState, Select, StatCard } from '@/components/ui';
import { CART_WINDOWS, type CartWindow } from '../client';
import { useCartAnalytics } from '../hooks/useAdminData';
import { errorMessage, formatCount, formatDateTime, formatInr } from '../lib/format';
import type { CartAnalytics, CartValueRow, PopularCartItem } from '../types';
import { PopularItemsChart, TrendsChart } from './charts';
import { ErrorState, ResponsiveTable, Skeleton, Thumb, type Column } from './shared';

const WINDOW_OPTIONS = CART_WINDOWS.map((d) => ({ value: String(d), label: `Last ${d} days` }));

const NO_DATA_HINT = 'Numbers appear here once signed-in shoppers start adding items to their cart in the store.';

function SectionTitle({ icon: Icon, children, hint }: { icon: typeof ShoppingCart; children: string; hint?: string }) {
  return (
    <div className="mb-4">
      <h2 className="flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
        <Icon className="h-5 w-5 text-savora-green-600" aria-hidden />
        {children}
      </h2>
      {hint && <p className="mt-1 text-sm text-savora-brown-500">{hint}</p>}
    </div>
  );
}

/** (a) Popular items: bar chart + ranked list. */
export function PopularItemsCard({ items, days }: { items: PopularCartItem[] | undefined; days: number }) {
  return (
    <Card data-testid="admin-cart-popular">
      <SectionTitle icon={ListOrdered} hint={`Most added to carts in the last ${days} days.`}>
        Popular items
      </SectionTitle>
      {!items ? (
        <Skeleton className="h-64" label="Loading popular items" />
      ) : items.length === 0 ? (
        <EmptyState icon={ShoppingCart} title="No cart activity yet" description={NO_DATA_HINT} className="!py-8" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <PopularItemsChart items={items} />
          <ol className="space-y-2" aria-label="Ranking of the most added items">
            {items.map((item, i) => (
              <li key={item.ingredientId} data-testid="admin-cart-popular-item" className="flex items-center gap-3 rounded-xl bg-savora-beige-50 p-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-savora-green-500 text-xs font-semibold text-white" aria-hidden>
                  {i + 1}
                </span>
                <Thumb src={item.imageUrl} alt={item.name} className="!h-10 !w-10" />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-savora-brown-800">{item.name}</p>
                  <p className="text-xs text-savora-brown-400">{item.category}</p>
                </div>
                <div className="shrink-0 text-right text-xs text-savora-brown-500">
                  <p className="text-sm font-semibold tabular-nums text-savora-brown-800">{`${formatCount(item.added)} added`}</p>
                  <p>{`${formatCount(item.users)} shopper${item.users === 1 ? '' : 's'}`}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  );
}

/** (b) Shopping trends: three totals + daily chart. */
export function TrendsCard({ trends, days }: { trends: CartAnalytics['trends'] | undefined; days: number }) {
  const empty = trends ? trends.totals.added + trends.totals.purchased + trends.totals.removed === 0 : false;
  return (
    <Card data-testid="admin-cart-trends">
      <SectionTitle icon={TrendingUp} hint={`Units added, purchased and removed per day, last ${days} days (UTC).`}>
        Shopping trends
      </SectionTitle>
      {!trends ? (
        <Skeleton className="h-72" label="Loading shopping trends" />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-2" data-testid="admin-cart-trend-totals">
            <Badge variant="green" size="md" data-testid="admin-cart-total-added">{`${formatCount(trends.totals.added)} added`}</Badge>
            <Badge variant="amber" size="md" data-testid="admin-cart-total-purchased">{`${formatCount(trends.totals.purchased)} purchased`}</Badge>
            <Badge variant="red" size="md" data-testid="admin-cart-total-removed">{`${formatCount(trends.totals.removed)} removed`}</Badge>
          </div>
          {empty ? (
            <EmptyState icon={TrendingUp} title="No shopping activity in this window" description={NO_DATA_HINT} className="!py-8" />
          ) : (
            <TrendsChart daily={trends.daily} />
          )}
        </>
      )}
    </Card>
  );
}

/** (c) Cart value: four tiles + the biggest carts. */
export function CartValueCard({ value }: { value: CartAnalytics['cartValue'] | undefined }) {
  const columns: Column<CartValueRow>[] = [
    { id: 'user', header: 'Shopper', noLabel: true, render: (r) => <span className="font-medium text-savora-brown-800">{r.userName}</span> },
    { id: 'items', header: 'Items', render: (r) => <span className="tabular-nums">{formatCount(r.itemCount)}</span> },
    { id: 'value', header: 'Cart value', render: (r) => <span className="font-semibold tabular-nums text-savora-brown-800">{formatInr(r.value)}</span> },
    { id: 'updated', header: 'Updated', render: (r) => <span className="whitespace-nowrap text-savora-brown-500">{formatDateTime(r.updatedAt)}</span> },
  ];
  return (
    <Card data-testid="admin-cart-value">
      <SectionTitle icon={Wallet} hint="Open carts right now (subtotal plus GST).">
        Cart value
      </SectionTitle>
      {!value ? (
        <Skeleton className="h-40" label="Loading cart value" />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Active carts" icon={ShoppingCart} value={<span data-testid="admin-cart-active">{formatCount(value.activeCarts)}</span>} />
            <StatCard
              label="Total value"
              icon={Wallet}
              iconClassName="bg-amber-50 text-amber-700"
              value={<span data-testid="admin-cart-total">{formatInr(value.totalValue)}</span>}
            />
            <StatCard
              label="Average cart"
              icon={Wallet}
              iconClassName="bg-sky-50 text-sky-700"
              value={<span data-testid="admin-cart-average">{formatInr(value.averageValue)}</span>}
            />
            <StatCard
              label="Largest cart"
              icon={Wallet}
              iconClassName="bg-violet-50 text-violet-700"
              value={<span data-testid="admin-cart-largest">{formatInr(value.largestValue)}</span>}
            />
          </div>
          {value.topCarts.length === 0 ? (
            <EmptyState icon={ShoppingCart} title="No open carts" description={NO_DATA_HINT} className="!py-6" />
          ) : (
            <div>
              <h3 className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">Biggest carts</h3>
              <ResponsiveTable
                caption="Biggest open carts"
                columns={columns}
                rows={value.topCarts}
                rowKey={(r) => r.userId}
                rowAttrs={() => ({ 'data-testid': 'admin-cart-row' })}
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** Everything the cart tab shows, from plain data (`undefined` = loading). */
export function CartView({ data, days }: { data: CartAnalytics | undefined; days: number }) {
  return (
    <div className="space-y-6">
      <PopularItemsCard items={data?.popularItems} days={days} />
      <TrendsCard trends={data?.trends} days={days} />
      <CartValueCard value={data?.cartValue} />
    </div>
  );
}

/** Cart analytics tab: a time window and the three sections (popular items, shopping trends, cart value). */
export default function CartTab() {
  const [days, setDays] = useState<CartWindow>(30);
  const { data, error, isValidating, mutate } = useCartAnalytics(days);

  return (
    <div className="space-y-6" aria-busy={isValidating}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <p className="max-w-xl text-sm text-savora-brown-500">
          What signed-in shoppers do in the store: which ingredients they add, what they buy and what is sitting in their carts.
        </p>
        <div className="sm:w-48">
          <Select
            label="Time window"
            value={String(days)}
            onChange={(e) => setDays(Number(e.target.value) as CartWindow)}
            options={WINDOW_OPTIONS}
            data-testid="admin-cart-days"
          />
        </div>
      </div>
      {error && !data ? (
        <ErrorState title="Could not load cart analytics" message={errorMessage(error)} onRetry={() => void mutate()} />
      ) : (
        // while a new window loads the previous numbers stay up, so the hints follow the data's own window
        <CartView data={data} days={data?.days ?? days} />
      )}
    </div>
  );
}
