'use client';

import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui';
import type { Analytics } from '../types';

/** Palette: green = food that was eaten, sand = donated, terracotta = wasted (distinct in lightness, always labelled). */
const COLORS = { consumed: '#5c7f5c', donated: '#c9b18a', wasted: '#c2603a' };
const REASON_COLORS = ['#c2603a', '#d98b5f', '#a64b2a', '#e3b08a', '#8f3d20', '#b58b72', '#7d6b5d'];

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const weekLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

interface WeeklyTipProps {
  active?: boolean;
  payload?: { payload: { label: string; consumed: number; donated: number; wasted: number; co2Avoided: number; co2Wasted: number } }[];
}

function WeeklyTip({ active, payload }: WeeklyTipProps) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-xl border border-savora-beige-200 bg-white p-3 text-xs shadow-soft-lg">
      <p className="mb-1 font-semibold text-savora-brown-800">Week of {p.label}</p>
      <p style={{ color: COLORS.consumed }}>Used: {rupees(p.consumed)}</p>
      <p style={{ color: '#937a51' }}>Donated: {rupees(p.donated)}</p>
      <p style={{ color: COLORS.wasted }}>Wasted: {rupees(p.wasted)}</p>
      <p className="mt-1 text-savora-brown-500">
        CO2e avoided {p.co2Avoided} kg · wasted {p.co2Wasted} kg
      </p>
    </div>
  );
}

export default function WasteCharts({ data }: { data: Analytics }) {
  const weekly = data.weekly.map((w) => ({
    label: weekLabel(w.weekStart),
    consumed: w.consumedValue,
    donated: w.donatedValue,
    wasted: w.wastedValue,
    co2Avoided: w.co2Avoided,
    co2Wasted: w.co2Wasted,
  }));
  const categories = data.byCategory.filter((c) => c.wastedValue > 0);
  const reasons = data.byReason;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="lg:col-span-2">
        <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Money by week</h3>
        <p className="mb-4 text-sm text-savora-brown-500">Food you used, donated or wasted, in rupees.</p>
        <div className="h-64" role="img" aria-label="Stacked bar chart of rupees used, donated and wasted per week">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weekly} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#735c46' }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 12, fill: '#735c46' }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `₹${v}`} width={52} />
              <Tooltip content={<WeeklyTip />} cursor={{ fill: 'rgba(201,177,138,0.15)' }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="consumed" name="Used" stackId="w" fill={COLORS.consumed} radius={[0, 0, 0, 0]} />
              <Bar dataKey="donated" name="Donated" stackId="w" fill={COLORS.donated} />
              <Bar dataKey="wasted" name="Wasted" stackId="w" fill={COLORS.wasted} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card>
        <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Where food goes to waste</h3>
        <p className="mb-4 text-sm text-savora-brown-500">Rupees wasted by food group.</p>
        {categories.length === 0 ? (
          <p className="py-10 text-center text-savora-brown-500">Nothing wasted in this period. 🎉</p>
        ) : (
          <div className="h-64" role="img" aria-label="Bar chart of rupees wasted by category">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categories} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 12, fill: '#735c46' }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `₹${v}`} />
                <YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 12, fill: '#735c46' }} tickLine={false} axisLine={false} />
                <Tooltip formatter={(v: number) => [rupees(v), 'Wasted']} cursor={{ fill: 'rgba(201,177,138,0.15)' }} />
                <Bar dataKey="wastedValue" name="Wasted" fill={COLORS.wasted} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card>
        <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Why it was wasted</h3>
        <p className="mb-4 text-sm text-savora-brown-500">Share of rupees wasted by reason.</p>
        {reasons.length === 0 ? (
          <p className="py-10 text-center text-savora-brown-500">No waste logged, nothing to explain.</p>
        ) : (
          <div className="flex flex-col items-center gap-4 sm:flex-row">
            <div className="h-52 w-full sm:w-1/2" role="img" aria-label="Donut chart of waste by reason">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={reasons} dataKey="valueInr" nameKey="label" innerRadius={48} outerRadius={80} paddingAngle={2}>
                    {reasons.map((r, i) => (
                      <Cell key={r.reason} fill={REASON_COLORS[i % REASON_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v: number, n: string) => [rupees(v), n]} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <ul className="w-full space-y-1.5 text-sm sm:w-1/2">
              {reasons.map((r, i) => (
                <li key={r.reason} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-savora-brown-700">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: REASON_COLORS[i % REASON_COLORS.length] }} aria-hidden />
                    {r.label}
                  </span>
                  <span className="tabular-nums text-savora-brown-500">
                    {r.count}× · {rupees(r.valueInr)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}
