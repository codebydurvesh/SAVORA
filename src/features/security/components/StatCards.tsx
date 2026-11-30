'use client';

import { Activity, AlertTriangle, Globe, Lock, ShieldCheck, ShieldHalf } from 'lucide-react';
import { StatCard } from '@/components/ui';
import type { Overview } from '../types';
import type { HeaderGrade } from '../lib/headers-grade';

const GRADE_CHIP: Record<HeaderGrade['grade'], string> = {
  A: 'bg-savora-green-50 text-savora-green-600',
  B: 'bg-savora-green-50 text-savora-green-600',
  C: 'bg-amber-50 text-amber-700',
  D: 'bg-orange-100 text-orange-800',
  F: 'bg-red-100 text-red-700',
};

/** KPI strip: events, block rate, critical events, distinct sources, active lockouts and the headers grade. */
export default function StatCards({ overview, grade }: { overview: Overview | undefined; grade: HeaderGrade | null }) {
  const t = overview?.totals;
  const dash = '-';
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
      <StatCard label="Events" value={t ? t.events.toLocaleString() : dash} icon={Activity} hint={overview ? `last ${overview.window.hours}h` : undefined} />
      <StatCard
        label="Blocked"
        value={t ? (t.events ? `${Math.round(t.blockRate * 1000) / 10}%` : dash) : dash}
        icon={ShieldCheck}
        hint={t ? `${t.blocked.toLocaleString()} requests` : undefined}
      />
      <StatCard
        label="Critical"
        value={t ? t.critical : dash}
        icon={AlertTriangle}
        iconClassName={t && t.critical ? 'bg-red-100 text-red-700' : 'bg-savora-beige-100 text-savora-brown-500'}
      />
      <StatCard label="Source IPs" value={t ? t.uniqueIps : dash} icon={Globe} iconClassName="bg-sky-50 text-sky-700" />
      <StatCard
        label="Active lockouts"
        value={overview ? overview.activeLockouts : dash}
        icon={Lock}
        iconClassName="bg-amber-50 text-amber-700"
      />
      <StatCard
        label="Headers grade"
        value={grade ? grade.grade : dash}
        icon={ShieldHalf}
        iconClassName={grade ? GRADE_CHIP[grade.grade] : 'bg-savora-beige-100 text-savora-brown-500'}
        hint={grade ? `${grade.score}/100` : 'checking...'}
      />
    </div>
  );
}
