'use client';

import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, EmptyState } from '@/components/ui';
import { Activity } from 'lucide-react';
import type { Overview } from '../types';

const BLOCKED = '#5c7f5c'; // savora green 500
const ALLOWED = '#c9a14a'; // warm amber: logged but not blocked
const AXIS = '#a98e6d';

function tick(iso: string, hours: number): string {
  const d = new Date(iso);
  return hours > 24 ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** Events over time, stacked blocked / logged-only (zero-filled bins from the server). */
export function Timeline({ overview }: { overview: Overview | undefined }) {
  const data = overview?.timeline ?? [];
  const empty = !data.some((d) => d.blocked + d.allowed > 0);
  return (
    <Card>
      <h2 className="mb-4 font-serif text-xl font-semibold text-savora-brown-800">Events over time</h2>
      {!overview ? (
        <div className="h-56 animate-pulse rounded-xl bg-savora-beige-100" aria-busy />
      ) : empty ? (
        <EmptyState icon={Activity} title="Nothing in this window" description="Pick a longer window or run the attack simulator." className="!py-8" />
      ) : (
        <div className="h-56" role="img" aria-label="Stacked area chart of blocked and logged security events over time">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e6ddd0" />
              <XAxis dataKey="t" tickFormatter={(v: string) => tick(v, overview.window.hours)} stroke={AXIS} fontSize={11} minTickGap={24} />
              <YAxis allowDecimals={false} stroke={AXIS} fontSize={11} />
              <Tooltip labelFormatter={(v) => new Date(String(v)).toLocaleString()} contentStyle={{ borderRadius: 12, borderColor: '#e6ddd0' }} />
              <Area type="monotone" dataKey="blocked" name="Blocked" stackId="1" stroke={BLOCKED} fill={BLOCKED} fillOpacity={0.55} />
              <Area type="monotone" dataKey="allowed" name="Logged only" stackId="1" stroke={ALLOWED} fill={ALLOWED} fillOpacity={0.55} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

/** Events by type (bar chart) and OWASP Top 10 category chips. */
export function TypeBreakdown({ overview }: { overview: Overview | undefined }) {
  const data = (overview?.byType ?? []).slice(0, 8).map((b) => ({ name: b.label, count: b.count, blocked: b.blocked }));
  return (
    <Card>
      <h2 className="mb-4 font-serif text-xl font-semibold text-savora-brown-800">By attack type</h2>
      {!overview ? (
        <div className="h-56 animate-pulse rounded-xl bg-savora-beige-100" aria-busy />
      ) : data.length === 0 ? (
        <p className="py-6 text-center text-sm text-savora-brown-400">No events yet.</p>
      ) : (
        <div style={{ height: Math.max(160, data.length * 32) }} role="img" aria-label="Bar chart of security events by attack type">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
              <XAxis type="number" allowDecimals={false} stroke={AXIS} fontSize={11} />
              <YAxis type="category" dataKey="name" width={130} stroke={AXIS} fontSize={11} />
              <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#e6ddd0' }} />
              <Bar dataKey="count" name="Events" fill={BLOCKED} radius={[0, 6, 6, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {overview && overview.byOwasp.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2" aria-label="OWASP Top 10:2021 categories">
          {overview.byOwasp.map((o) => (
            <span key={o.id} title={o.label} className="rounded-full bg-savora-beige-100 px-3 py-1 text-xs font-medium text-savora-brown-700">
              {o.id} <span className="text-savora-brown-400">{o.label}</span> {o.count}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Top attacker IPs table. */
export function TopIps({ overview }: { overview: Overview | undefined }) {
  const rows = overview?.topIps ?? [];
  return (
    <Card>
      <h2 className="mb-4 font-serif text-xl font-semibold text-savora-brown-800">Top source IPs</h2>
      {!overview ? (
        <div className="h-32 animate-pulse rounded-xl bg-savora-beige-100" aria-busy />
      ) : rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-savora-brown-400">No sources in this window.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-savora-brown-400">
              <tr>
                <th className="pb-2 pr-4 font-medium">IP</th>
                <th className="pb-2 pr-4 font-medium">Events</th>
                <th className="pb-2 pr-4 font-medium">Types</th>
                <th className="pb-2 font-medium">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ip} className="border-t border-savora-beige-200">
                  <td className="py-2 pr-4 font-mono text-xs">{r.ip}</td>
                  <td className="py-2 pr-4 font-semibold">{r.count}</td>
                  <td className="py-2 pr-4 text-savora-brown-500">{r.types.map((t) => t.replace(/_/g, ' ')).join(', ')}</td>
                  <td className="py-2 text-savora-brown-400">{new Date(r.lastSeen).toLocaleTimeString('en-GB', { hour12: false })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
