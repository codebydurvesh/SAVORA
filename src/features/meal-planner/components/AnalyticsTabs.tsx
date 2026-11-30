'use client';

import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Dices, Info, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AiBadge, Badge, Button, Tabs } from '@/components/ui';
import { CHART_COLORS, DAY_SHORT, SLOT_LABEL, SLOT_ORDER } from '../lib/config';
import { inr } from '../lib/format';
import type { PlanView } from '../types';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'nutrition', label: 'Nutrition' },
  { id: 'cost', label: 'Cost' },
  { id: 'optimizer', label: 'Optimiser' },
];

const AXIS = { fontSize: 11, fill: '#8f7456' };

function Chart({ label, height = 240, children }: { label: string; height?: number; children: React.ReactElement }) {
  return (
    <div role="img" aria-label={label} style={{ width: '100%', height }}>
      <ResponsiveContainer>{children}</ResponsiveContainer>
    </div>
  );
}

const LEVEL_ICON = { good: CheckCircle2, info: Info, warn: AlertTriangle } as const;
const LEVEL_CLASS = { good: 'text-savora-green-600', info: 'text-sky-600', warn: 'text-amber-600' } as const;

function Overview({ plan }: { plan: PlanView }) {
  const a = plan.analysis;
  const high = a.flags.filter((f) => f.level === 'high');
  const other = a.flags.filter((f) => f.level !== 'high' && f.type !== 'empty');
  return (
    <div className="space-y-4">
      {high.length > 0 && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="mb-1 flex items-center gap-2 font-semibold"><ShieldAlert className="h-4 w-4" aria-hidden /> Check these meals</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {high.slice(0, 5).map((f, i) => <li key={i}>{f.message}</li>)}
          </ul>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { l: 'Calories vs target', v: `${a.weekly.targetPct.calories}%`, h: `${Math.round(a.weekly.avgNutrition.calories)} kcal/day` },
          { l: 'Protein vs target', v: `${a.weekly.targetPct.protein}%`, h: `${Math.round(a.weekly.avgNutrition.protein)} g/day` },
          { l: 'Variety score', v: `${a.variety.score}`, h: `${a.variety.distinctRecipes} recipes, ${a.variety.cuisines} cuisines` },
          { l: 'Ingredient overlap', v: `${Math.round(a.overlap.ratio * 100)}%`, h: a.overlap.sharedFoods.slice(0, 2).join(', ') || 'shared ingredients cut waste' },
        ].map((k) => (
          <div key={k.l} className="rounded-xl bg-savora-beige-50 p-4">
            <p className="text-2xl font-bold text-savora-brown-800">{k.v}</p>
            <p className="text-sm text-savora-brown-600">{k.l}</p>
            <p className="truncate text-xs text-savora-brown-400">{k.h}</p>
          </div>
        ))}
      </div>
      <ul className="space-y-2" aria-label="Insights">
        {a.insights.map((ins, i) => {
          const Icon = LEVEL_ICON[ins.level];
          return (
            <li key={i} className="flex gap-2 text-sm text-savora-brown-700">
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${LEVEL_CLASS[ins.level]}`} aria-hidden />
              {ins.text}
            </li>
          );
        })}
      </ul>
      {other.length > 0 && (
        <ul className="space-y-1 text-sm text-amber-800">
          {other.slice(0, 4).map((f, i) => <li key={i}>- {f.message}</li>)}
        </ul>
      )}
      {a.pantry.unusedExpiring.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-savora-brown-500">Expiring soon, unused:</span>
          {a.pantry.unusedExpiring.map((u) => (
            <Link key={u.name} href="/pantry" className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100">
              {u.name} - {u.daysLeft}d
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Nutrition({ plan }: { plan: PlanView }) {
  const a = plan.analysis;
  const perDay = a.days.map((d) => ({
    day: DAY_SHORT[d.dayIndex],
    target: d.target.calories,
    ...Object.fromEntries(SLOT_ORDER.map((s) => [s, Math.round(d.slotKcal[s])])),
  }));
  const pctRows = [
    { name: 'Calories', v: a.weekly.targetPct.calories },
    { name: 'Protein', v: a.weekly.targetPct.protein },
    { name: 'Carbs', v: a.weekly.targetPct.carbs },
    { name: 'Fat', v: a.weekly.targetPct.fat },
    { name: 'Fibre', v: a.weekly.targetPct.fiber },
    { name: 'Sodium (limit)', v: a.weekly.sodiumPct },
  ];
  const macros = a.days.map((d) => ({ day: DAY_SHORT[d.dayIndex], Protein: Math.round(d.nutrition.protein * 4), Carbs: Math.round(d.nutrition.carbs * 4), Fat: Math.round(d.nutrition.fat * 9) }));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Calories per day vs target (kcal)</h4>
        <Chart label="Stacked bars of calories per day by meal with the daily target line">
          <ComposedChart data={perDay} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="day" tick={AXIS} />
            <YAxis tick={AXIS} />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {SLOT_ORDER.map((s) => <Bar key={s} dataKey={s} name={SLOT_LABEL[s]} stackId="k" fill={CHART_COLORS.slots[s]} radius={s === 'dinner' ? [4, 4, 0, 0] : 0} />)}
            <Line dataKey="target" name="Target" stroke={CHART_COLORS.target} strokeDasharray="5 4" dot={false} strokeWidth={2} />
          </ComposedChart>
        </Chart>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Weekly average vs target (% of target)</h4>
        <Chart label="Horizontal bars showing percent of target for calories, protein, carbs, fat, fibre and sodium" height={250}>
          <BarChart data={pctRows} layout="vertical" margin={{ top: 4, right: 16, left: 16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} horizontal={false} />
            <XAxis type="number" domain={[0, 140]} tick={AXIS} unit="%" />
            <YAxis type="category" dataKey="name" tick={AXIS} width={92} />
            <Tooltip formatter={(v) => `${v}%`} />
            <ReferenceLine x={100} stroke={CHART_COLORS.target} strokeDasharray="4 3" />
            <Bar dataKey="v" radius={[0, 4, 4, 0]}>
              {pctRows.map((r) => <Cell key={r.name} fill={r.name.startsWith('Sodium') ? (r.v > 100 ? CHART_COLORS.red : CHART_COLORS.amber) : r.v >= 90 && r.v <= 112 ? CHART_COLORS.green : CHART_COLORS.amber} />)}
            </Bar>
          </BarChart>
        </Chart>
      </div>
      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Macro split per day (kcal)</h4>
        <Chart label="Stacked bars of protein, carbohydrate and fat calories per day" height={250}>
          <BarChart data={macros} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="day" tick={AXIS} />
            <YAxis tick={AXIS} />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="Protein" stackId="m" fill={CHART_COLORS.protein} />
            <Bar dataKey="Carbs" stackId="m" fill={CHART_COLORS.carbs} />
            <Bar dataKey="Fat" stackId="m" fill={CHART_COLORS.fat} radius={[4, 4, 0, 0]} />
          </BarChart>
        </Chart>
      </div>
    </div>
  );
}

function Cost({ plan }: { plan: PlanView }) {
  const a = plan.analysis;
  const perDay = a.days.map((d) => ({ day: DAY_SHORT[d.dayIndex], Cost: Math.round(d.gross) }));
  const total = a.costByGroup.reduce((s, g) => s + g.cost, 0);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Where the money goes (after pantry)</h4>
        {a.costByGroup.length === 0 ? (
          <p className="text-sm text-savora-brown-500">No priced ingredients yet.</p>
        ) : (
          <div className="grid items-center gap-2 sm:grid-cols-2">
            <Chart label={`Donut chart of spending by category, total ${inr(total)}`} height={210}>
              <PieChart>
                <Pie data={a.costByGroup} dataKey="cost" nameKey="group" innerRadius={52} outerRadius={84} paddingAngle={2}>
                  {a.costByGroup.map((_, i) => <Cell key={i} fill={CHART_COLORS.groups[i % CHART_COLORS.groups.length]} />)}
                </Pie>
                <Tooltip formatter={(v) => inr(Number(v))} />
              </PieChart>
            </Chart>
            <ul className="space-y-1.5 text-sm">
              {a.costByGroup.map((g, i) => (
                <li key={g.group} className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-sm" style={{ background: CHART_COLORS.groups[i % CHART_COLORS.groups.length] }} aria-hidden />
                  <span className="flex-1 text-savora-brown-700">{g.group}</span>
                  <span className="font-medium text-savora-brown-800">{inr(g.cost)}</span>
                  <span className="w-9 text-right text-xs text-savora-brown-400">{g.pct}%</span>
                </li>
              ))}
              {a.weekly.pantrySavings > 0.5 && <li className="pt-1 text-xs text-savora-green-700">Pantry covers another {inr(a.weekly.pantrySavings)}</li>}
            </ul>
          </div>
        )}
      </div>
      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Cost per day (list prices)</h4>
        <Chart label="Bars of plan cost per day against an even daily budget line" height={210}>
          <BarChart data={perDay} margin={{ top: 4, right: 8, left: -4, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
            <XAxis dataKey="day" tick={AXIS} />
            <YAxis tick={AXIS} />
            <Tooltip formatter={(v) => inr(Number(v))} />
            {a.weekly.budget > 0 && <ReferenceLine y={Math.round(a.weekly.budget / 7)} stroke={CHART_COLORS.target} strokeDasharray="5 4" label={{ value: 'daily budget', position: 'insideTopRight', fontSize: 10, fill: '#735c46' }} />}
            <Bar dataKey="Cost" fill={CHART_COLORS.protein} radius={[4, 4, 0, 0]} />
          </BarChart>
        </Chart>
      </div>
      <div className="lg:col-span-2">
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Priciest meals</h4>
        <ol className="grid gap-1.5 sm:grid-cols-2 text-sm">
          {a.priciestMeals.map((m, i) => (
            <li key={i} className="flex justify-between rounded-lg bg-savora-beige-50 px-3 py-2">
              <span className="truncate pr-2 text-savora-brown-700">{DAY_SHORT[m.dayIndex]} {SLOT_LABEL[m.slot].toLowerCase()} - {m.title}</span>
              <span className="font-medium text-savora-brown-800">{inr(m.cost)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function Optimizer({ plan, onReroll, busy }: { plan: PlanView; onReroll: () => void; busy: boolean }) {
  const o = plan.optimizer;
  if (!o) return <p className="text-sm text-savora-brown-500">This plan was built by hand, so there are no optimiser statistics.</p>;
  const n = o.trace.length;
  const curve = o.trace.map((j, i) => ({ step: Math.round((i / Math.max(1, n - 1)) * 100), best: j, temp: o.t0 ? o.t0 * Math.pow(0.005, i / Math.max(1, n - 1)) : undefined }));
  const names = Object.keys(o.components.after);
  const comps = names.map((k) => ({ name: k, Greedy: o.components.before[k] ?? 0, Final: o.components.after[k] ?? 0 })).filter((c) => c.name !== 'anchor' || c.Greedy || c.Final);
  const gain = o.initialJ !== 0 ? Math.round(((o.initialJ - o.finalJ) / Math.abs(o.initialJ)) * 100) : 0;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {o.engine === 'ai' ? <AiBadge /> : <Badge variant="green">Smart rules</Badge>}
        <Badge variant="beige">seed {o.seed}</Badge>
        {o.truncated && <Badge variant="amber">stopped early (time limit)</Badge>}
        <Button size="sm" variant="outline" onClick={onReroll} disabled={busy} leftIcon={<Dices className="h-4 w-4" />}>Re-roll (new seed)</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ['Iterations', o.iterations.toLocaleString('en-IN')],
          ['Restarts', String(o.restarts)],
          ['Accepted', `${o.iterations ? Math.round((o.accepted / o.iterations) * 100) : 0}%`],
          ['Time', `${o.elapsedMs} ms`],
          ['Greedy J', o.initialJ.toFixed(3)],
          ['Final J', `${o.finalJ.toFixed(3)}${gain > 0 ? ` (-${gain}%)` : ''}`],
        ].map(([l, v]) => (
          <div key={l} className="rounded-xl bg-savora-beige-50 p-3">
            <p className="text-lg font-bold text-savora-brown-800">{v}</p>
            <p className="text-xs text-savora-brown-500">{l}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Convergence (best objective vs search progress)</h4>
          <Chart label="Line chart of the best objective value falling as simulated annealing cools" height={220}>
            <LineChart data={curve} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} />
              <XAxis dataKey="step" tick={AXIS} unit="%" />
              <YAxis yAxisId="j" tick={AXIS} domain={['auto', 'auto']} />
              <YAxis yAxisId="t" orientation="right" tick={AXIS} hide />
              <Tooltip formatter={(v) => Number(v).toFixed(3)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line yAxisId="j" dataKey="best" name="Best J" stroke={CHART_COLORS.green} strokeWidth={2.5} dot={false} />
              {o.t0 ? <Line yAxisId="t" dataKey="temp" name="Temperature" stroke={CHART_COLORS.amber} strokeDasharray="4 3" dot={false} /> : null}
            </LineChart>
          </Chart>
        </div>
        <div>
          <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Objective terms, greedy start vs final (lower is better, overlap/pantry are bonuses)</h4>
          <Chart label="Grouped bars comparing each objective term for the greedy start and the final plan" height={220}>
            <BarChart data={comps} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_COLORS.grid} vertical={false} />
              <XAxis dataKey="name" tick={{ ...AXIS, fontSize: 10 }} interval={0} />
              <YAxis tick={AXIS} />
              <Tooltip formatter={(v) => Number(v).toFixed(3)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Greedy" fill={CHART_COLORS.carbs} radius={[3, 3, 0, 0]} />
              <Bar dataKey="Final" fill={CHART_COLORS.green} radius={[3, 3, 0, 0]} />
            </BarChart>
          </Chart>
        </div>
      </div>
      <p className="text-xs leading-relaxed text-savora-brown-500">
        Why simulated annealing: single-meal swaps change the objective only slightly, locks are just frozen variables, and budget / overlap / pantry are
        whole-week terms that a genetic algorithm&apos;s crossover would keep breaking. A greedy construction gives the start, annealing escapes local
        optima, and a 1-opt polish plus a budget repair finish the plan. The same seed always gives the same plan.
      </p>
      {o.aiRationale && (
        <div className="rounded-xl bg-violet-50 p-4 text-sm text-violet-900">
          <p className="mb-1 font-semibold">AI rationale</p>
          <p>{o.aiRationale}</p>
          {o.aiTips && o.aiTips.length > 0 && <ul className="mt-2 list-disc pl-5">{o.aiTips.map((t, i) => <li key={i}>{t}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

export default function AnalyticsTabs({ plan, onReroll, busy }: { plan: PlanView; onReroll: () => void; busy: boolean }) {
  const [tab, setTab] = useState('overview');
  return (
    <div className="card" data-testid="analytics">
      <Tabs tabs={TABS} active={tab} onChange={setTab} ariaLabel="Plan analysis" className="mb-5" />
      {tab === 'overview' && <Overview plan={plan} />}
      {tab === 'nutrition' && <Nutrition plan={plan} />}
      {tab === 'cost' && <Cost plan={plan} />}
      {tab === 'optimizer' && <Optimizer plan={plan} onReroll={onReroll} busy={busy} />}
    </div>
  );
}
