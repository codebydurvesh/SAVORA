'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Radio, ShieldCheck, ShieldOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge, Card, EmptyState, Input, Modal, Select } from '@/components/ui';
import { OWASP_LABELS } from '@/lib/security/owasp';
import { cn } from '@/lib/utils';
import { SEVERITY_STYLES, type EventDTO } from '../types';
import type { LiveFeedState } from '../hooks/useSecurityPoll';

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour12: false });
}

/**
 * Detail drawer. EVERY value shown here may be attacker-controlled (payload, user agent, path), so everything is
 * rendered as plain React text - never dangerouslySetInnerHTML - and the stored payload is already truncated and
 * control-stripped. (Second-order XSS into the admin view is a tested threat.)
 */
export function EventDetails({ event }: { event: EventDTO }) {
  const rows: [string, string | undefined][] = [
    ['Reference', event.eventId],
    ['Time', new Date(event.createdAt).toLocaleString()],
    ['Type', `${event.label} (${event.type})`],
    ['OWASP', `${event.owasp} - ${OWASP_LABELS[event.owasp] ?? 'Other'}`],
    ['Severity', event.severity],
    ['Outcome', event.blocked ? 'Blocked' : 'Logged (not blocked)'],
    ['Source IP', event.ip],
    ['Request', `${event.method ?? ''} ${event.path}`.trim()],
    ['Account', event.emailMasked],
    ['User agent', event.userAgent],
    ['Rules', event.ruleIds.length ? event.ruleIds.join(', ') : undefined],
    ['Score', event.score != null ? String(event.score) : undefined],
  ];
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-savora-brown-400">{k}</dt>
              <dd className="break-all text-savora-brown-800">{v}</dd>
            </div>
          ))}
      </dl>
      {event.payload && (
        <div>
          <p className="mb-1 text-savora-brown-400">Payload (inert text)</p>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-savora-beige-50 p-3 text-xs text-savora-brown-800">
            {event.payload}
          </pre>
        </div>
      )}
      {event.details && (
        <div>
          <p className="mb-1 text-savora-brown-400">Details</p>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-savora-beige-50 p-3 text-xs text-savora-brown-800">
            {JSON.stringify(event.details, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

const ALL = 'all';

/** Live attack feed (3 s polling) with filters. Rows carry `data-testid="feed-row"` and `data-ref`. */
export default function LiveFeed({ feed, paused, onTogglePause }: { feed: LiveFeedState; paused: boolean; onTogglePause: () => void }) {
  const [type, setType] = useState(ALL);
  const [severity, setSeverity] = useState(ALL);
  const [outcome, setOutcome] = useState(ALL);
  const [ip, setIp] = useState('');
  const [open, setOpen] = useState<EventDTO | null>(null);

  const types = useMemo(() => [...new Set(feed.events.map((e) => e.type))].sort(), [feed.events]);
  const rows = useMemo(
    () =>
      feed.events.filter(
        (e) =>
          (type === ALL || e.type === type) &&
          (severity === ALL || e.severity === severity) &&
          (outcome === ALL || (outcome === 'blocked') === e.blocked) &&
          (!ip.trim() || e.ip.includes(ip.trim()))
      ),
    [feed.events, type, severity, outcome, ip]
  );

  return (
    <Card className="flex flex-col" data-testid="live-feed-card">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <Radio className={cn('h-5 w-5', paused ? 'text-savora-brown-300' : 'text-savora-green-500')} aria-hidden />
          Live attack feed
        </h2>
        <div className="flex items-center gap-3 text-xs text-savora-brown-500">
          {feed.backoffSec ? <Badge variant="amber">rate limited, retrying in {feed.backoffSec}s</Badge> : null}
          <span>{paused ? 'Paused' : 'Updating every 3 s'}</span>
          <button
            type="button"
            onClick={onTogglePause}
            className="rounded-lg border border-savora-beige-300 px-3 py-1 font-medium text-savora-brown-700 hover:bg-savora-beige-100"
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Select
          aria-label="Filter by type"
          value={type}
          onChange={(e) => setType(e.target.value)}
          options={[{ value: ALL, label: 'All types' }, ...types.map((t) => ({ value: t, label: t.replace(/_/g, ' ') }))]}
        />
        <Select
          aria-label="Filter by severity"
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          options={[ALL, 'low', 'medium', 'high', 'critical'].map((v) => ({ value: v, label: v === ALL ? 'All severities' : v }))}
        />
        <Select
          aria-label="Filter by outcome"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          options={[
            { value: ALL, label: 'Any outcome' },
            { value: 'blocked', label: 'Blocked' },
            { value: 'logged', label: 'Logged only' },
          ]}
        />
        <Input aria-label="Filter by IP" placeholder="Filter by IP" value={ip} onChange={(e) => setIp(e.target.value)} />
      </div>

      {feed.error && <p className="mb-2 rounded-xl bg-red-50 p-3 text-sm text-red-600">{feed.error}</p>}

      <div data-testid="live-feed" aria-live="off">
        {feed.loading ? (
          <div className="space-y-2" aria-busy>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-xl bg-savora-beige-100" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No attacks recorded"
            description="Everything quiet. Run npm run attack:sim (or simulate-attack.bat) to watch SAVORA Shield work."
          />
        ) : (
          <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
            <AnimatePresence initial={false}>
              {rows.map((e) => (
                <motion.li
                  key={e.eventId}
                  layout="position"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <button
                    type="button"
                    data-testid="feed-row"
                    data-ref={e.eventId}
                    onClick={() => setOpen(e)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-savora-beige-200 bg-white px-3 py-2 text-left text-sm transition-colors hover:bg-savora-beige-50"
                  >
                    <span className="font-mono text-xs text-savora-brown-400">{clock(e.createdAt)}</span>
                    <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase', SEVERITY_STYLES[e.severity])}>
                      {e.severity}
                    </span>
                    <span className="font-medium text-savora-brown-800">{e.label}</span>
                    <span className="font-mono text-xs text-savora-brown-500">{e.ip}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-xs text-savora-brown-400">{e.path}</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 text-xs font-semibold',
                        e.blocked ? 'text-savora-green-600' : 'text-amber-700'
                      )}
                    >
                      {e.blocked ? <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> : <ShieldOff className="h-3.5 w-3.5" aria-hidden />}
                      {e.blocked ? 'BLOCKED' : 'LOGGED'}
                    </span>
                    <span className="font-mono text-[11px] text-savora-brown-400">{e.eventId}</span>
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>

      <Modal open={!!open} onClose={() => setOpen(null)} title="Security event" size="lg">
        {open && <EventDetails event={open} />}
      </Modal>
    </Card>
  );
}
