'use client';

import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge, PageHeader, Select } from '@/components/ui';
import { useLiveFeed, useOverview } from '../hooks/useSecurityPoll';
import type { HeaderGrade } from '../lib/headers-grade';
import { WINDOW_OPTIONS, type WindowHours } from '../types';
import AiUsagePanel from './AiUsagePanel';
import { Timeline, TopIps, TypeBreakdown } from './Charts';
import HeadersCheck from './HeadersCheck';
import IncidentDigest from './IncidentDigest';
import LiveFeed from './LiveFeed';
import LockoutsPanel from './LockoutsPanel';
import StatCards from './StatCards';
import WafPlayground from './WafPlayground';

/** Admin Security Center: live feed, stats, lockouts, headers self-check, AI usage, WAF playground, incident digest. */
export default function SecurityDashboard() {
  const [hours, setHours] = useState<WindowHours>(24);
  const [paused, setPaused] = useState(false);
  const [grade, setGrade] = useState<HeaderGrade | null>(null);

  const overview = useOverview(hours, paused);
  const feed = useLiveFeed(paused);

  return (
    <div data-testid="security-dashboard" className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="Security Center"
        description="Everything SAVORA Shield sees, blocks and locks, live."
        badge={
          <Badge variant="green" size="md">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Shield {overview.data?.shield.mode === 'monitor' ? 'monitoring' : 'active'}
          </Badge>
        }
        actions={
          <div className="w-44">
            <Select
              aria-label="Time window"
              value={String(hours)}
              onChange={(e) => setHours(Number(e.target.value) as WindowHours)}
              options={WINDOW_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
            />
          </div>
        }
      />

      {overview.error && !overview.data && (
        <p className="mb-6 rounded-xl bg-red-50 p-4 text-sm text-red-600">Could not load the overview: {overview.error instanceof Error ? overview.error.message : 'unknown error'}</p>
      )}
      {overview.data && (
        <p className="mb-4 flex flex-wrap gap-2 text-xs text-savora-brown-500">
          <Badge variant="beige">CSP: {overview.data.shield.cspMode}</Badge>
          <Badge variant="beige">WAF rules: {overview.data.shield.wafRules}</Badge>
          <Badge variant="beige">OWASP Top 10:2021 mapping</Badge>
        </p>
      )}

      <div className="space-y-6">
        <StatCards overview={overview.data} grade={grade} />

        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <LiveFeed feed={feed} paused={paused} onTogglePause={() => setPaused((p) => !p)} />
          </div>
          <div className="space-y-6 lg:col-span-2">
            <Timeline overview={overview.data} />
            <TypeBreakdown overview={overview.data} />
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <TopIps overview={overview.data} />
          <LockoutsPanel paused={paused} />
        </div>

        <HeadersCheck onGrade={setGrade} />

        <div className="grid gap-6 lg:grid-cols-2">
          <AiUsagePanel />
          <WafPlayground />
        </div>

        <IncidentDigest hours={hours} />
      </div>
    </div>
  );
}
