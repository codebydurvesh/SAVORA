'use client';

import { useEffect, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDayShort } from '../lib/dates';
import type { DayStatus, SeriesPoint } from '../types';

const STATUS_COLOR: Record<DayStatus, string> = { on: '#5c7f5c', under: '#c9b18a', over: '#e0a526', none: '#e8dcc8' };
const STATUS_TEXT: Record<DayStatus, string> = { on: 'On target', under: 'Under target', over: 'Over target', none: 'Not logged' };

/** Daily calories as bars (colour = status vs target), the target as a line and the 7-day average as a trend line. */
export default function TrendChart({ days, target }: { days: SeriesPoint[]; target: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const data = days.map((d) => ({
    date: d.date,
    label: d.date.slice(5).replace('-', '/'),
    calories: d.logged ? Math.round(d.nutrients.calories) : 0,
    sma7: d.sma7,
    status: d.status,
  }));
  const tickEvery = data.length > 14 ? Math.ceil(data.length / 8) - 1 : 0;

  return (
    <div>
      <div className="h-64" role="img" aria-label={`Daily calories for the last ${days.length} days against a target of ${target} kcal`}>
        {mounted && (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e8dcc8" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={tickEvery} />
              <YAxis tick={{ fontSize: 11 }} width={44} />
              <Tooltip
                formatter={(v, name) => (name === 'calories' ? [`${v} kcal`, 'Calories'] : [`${v} kcal`, '7-day average'])}
                labelFormatter={(_, p) => (p?.[0]?.payload ? `${formatDayShort(p[0].payload.date)} - ${STATUS_TEXT[p[0].payload.status as DayStatus]}` : '')}
              />
              <ReferenceLine y={target} stroke="#476647" strokeDasharray="5 4" label={{ value: `Target ${target}`, position: 'insideTopRight', fontSize: 11, fill: '#476647' }} />
              <Bar dataKey="calories" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map((d) => (
                  <Cell key={d.date} fill={STATUS_COLOR[d.status]} />
                ))}
              </Bar>
              <Line type="monotone" dataKey="sma7" stroke="#735c46" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-savora-brown-500" aria-hidden>
        {(['on', 'under', 'over'] as const).map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_COLOR[s] }} />
            {STATUS_TEXT[s]}
          </li>
        ))}
        <li className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-savora-brown-700" /> 7-day average</li>
      </ul>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-savora-brown-500">View as table</summary>
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-savora-beige-200">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-savora-beige-50 text-left text-savora-brown-400">
              <tr><th scope="col" className="px-3 py-1.5">Day</th><th scope="col" className="px-3 py-1.5 text-right">kcal</th><th scope="col" className="px-3 py-1.5">Status</th></tr>
            </thead>
            <tbody>
              {[...days].reverse().map((d) => (
                <tr key={d.date} className="border-t border-savora-beige-100">
                  <td className="px-3 py-1.5">{formatDayShort(d.date)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{d.logged ? Math.round(d.nutrients.calories) : '-'}</td>
                  <td className="px-3 py-1.5">{STATUS_TEXT[d.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
