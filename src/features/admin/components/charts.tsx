'use client';

import { BarChart3 } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState } from '@/components/ui';
import { formatDay, shorten } from '../lib/format';
import type { AdminOverview, CartTrendPoint, PopularCartItem } from '../types';
import { SrTable } from './shared';

/**
 * Charts, in the style of the Security Center ones (same palette, tooltip and axis look). Each chart is a `role="img"` with
 * an `aria-label` that spells out the numbers, and is followed by a screen-reader-only table with the same data (the table
 * is a sibling, not a child: children of role="img" are hidden from assistive technology).
 */

export const COLORS = {
  green: '#5c7f5c', // savora green 500
  amber: '#c9a14a',
  clay: '#b5654a',
  axis: '#a98e6d',
  grid: '#e6ddd0',
} as const;

const TOOLTIP_STYLE = { borderRadius: 12, borderColor: COLORS.grid } as const;

/** Recipes per category (zero-filled by the server), horizontal bars. */
export function RecipesByCategoryChart({ data }: { data: AdminOverview['recipesByCategory'] }) {
  const total = data.reduce((sum, d) => sum + d.count, 0);
  if (data.length === 0 || total === 0) {
    return <EmptyState icon={BarChart3} title="No recipes yet" description="The chart fills in as recipes are published." className="!py-8" />;
  }
  const label = `Bar chart of recipes per category: ${data.map((d) => `${d.category} ${d.count}`).join(', ')}`;
  return (
    <>
      <div style={{ height: Math.max(200, data.length * 40) }} role="img" aria-label={label} data-testid="admin-chart-categories">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 28, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} horizontal={false} />
            <XAxis type="number" allowDecimals={false} stroke={COLORS.axis} fontSize={11} />
            <YAxis type="category" dataKey="category" width={84} stroke={COLORS.axis} fontSize={12} />
            <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: '#f9f6f1' }} />
            <Bar dataKey="count" name="Recipes" fill={COLORS.green} radius={[0, 6, 6, 0]}>
              <LabelList dataKey="count" position="right" fontSize={11} fill={COLORS.axis} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <SrTable caption="Recipes per category" headers={['Category', 'Recipes']} rows={data.map((d) => [d.category, d.count])} />
    </>
  );
}

/** Most added cart items: added vs purchased units, horizontal bars (names shortened on the axis, full name in the tooltip). */
export function PopularItemsChart({ items }: { items: PopularCartItem[] }) {
  const data = items.map((i) => ({ name: i.name, label: shorten(i.name, 16), added: i.added, purchased: i.purchased }));
  const label = `Horizontal bar chart of the most added cart items: ${items.map((i) => `${i.name} ${i.added} added, ${i.purchased} purchased`).join('; ')}`;
  return (
    <>
      <div style={{ height: Math.max(200, data.length * 44) }} role="img" aria-label={label} data-testid="admin-chart-popular">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} horizontal={false} />
            <XAxis type="number" allowDecimals={false} stroke={COLORS.axis} fontSize={11} />
            <YAxis type="category" dataKey="label" width={110} stroke={COLORS.axis} fontSize={11} />
            <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: '#f9f6f1' }} labelFormatter={(_, payload) => String(payload?.[0]?.payload?.name ?? '')} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="added" name="Added" fill={COLORS.green} radius={[0, 6, 6, 0]} />
            <Bar dataKey="purchased" name="Purchased" fill={COLORS.amber} radius={[0, 6, 6, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <SrTable caption="Most added cart items" headers={['Item', 'Added', 'Purchased', 'Removed', 'Shoppers']} rows={items.map((i) => [i.name, i.added, i.purchased, i.removed, i.users])} />
    </>
  );
}

/** Daily added / purchased / removed units (overlapping areas, zero-filled days from the server). */
export function TrendsChart({ daily }: { daily: CartTrendPoint[] }) {
  const sum = (key: 'added' | 'purchased' | 'removed') => daily.reduce((s, d) => s + d[key], 0);
  const label = `Area chart of cart activity per day over ${daily.length} days: ${sum('added')} units added, ${sum('purchased')} purchased, ${sum('removed')} removed`;
  return (
    <>
      <div className="h-64" role="img" aria-label={label} data-testid="admin-chart-trends">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={daily} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={COLORS.grid} />
            <XAxis dataKey="date" tickFormatter={formatDay} stroke={COLORS.axis} fontSize={11} minTickGap={28} />
            <YAxis allowDecimals={false} stroke={COLORS.axis} fontSize={11} />
            <Tooltip contentStyle={TOOLTIP_STYLE} labelFormatter={(v) => formatDay(String(v))} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            <Area type="monotone" dataKey="added" name="Added" stroke={COLORS.green} fill={COLORS.green} fillOpacity={0.3} />
            <Area type="monotone" dataKey="purchased" name="Purchased" stroke={COLORS.amber} fill={COLORS.amber} fillOpacity={0.3} />
            <Area type="monotone" dataKey="removed" name="Removed" stroke={COLORS.clay} fill={COLORS.clay} fillOpacity={0.25} strokeDasharray="4 3" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <SrTable caption="Cart activity per day" headers={['Day', 'Added', 'Purchased', 'Removed']} rows={daily.map((d) => [d.date, d.added, d.purchased, d.removed])} />
    </>
  );
}
