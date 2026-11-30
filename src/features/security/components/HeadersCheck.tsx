'use client';

import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Card } from '@/components/ui';
import { cn } from '@/lib/utils';
import { gradeHeaders, type CheckStatus, type HeaderGrade } from '../lib/headers-grade';

const TARGETS = [
  { path: '/login', label: 'Page' },
  { path: '/api/health', label: 'API' },
] as const;

const STATUS_STYLE: Record<CheckStatus, string> = {
  pass: 'text-savora-green-600',
  warn: 'text-amber-700',
  fail: 'text-red-600',
  na: 'text-savora-brown-400',
};
const STATUS_ICON: Record<CheckStatus, string> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', na: 'N/A' };

type Result = { label: string; path: string; grade: HeaderGrade } | { label: string; path: string; error: string };

/**
 * Security-headers self-check: the browser fetches this app's own `/login` page and `/api/health`, reads the response
 * headers (same origin, so all of them are visible) and grades them with `gradeHeaders`.
 */
export default function HeadersCheck({ onGrade }: { onGrade: (grade: HeaderGrade) => void }) {
  const [results, setResults] = useState<Result[] | null>(null);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    const https = window.location.protocol === 'https:';
    const out: Result[] = [];
    for (const t of TARGETS) {
      try {
        const res = await fetch(t.path, { cache: 'no-store', credentials: 'same-origin' });
        const headers: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          headers[k] = v;
        });
        out.push({ ...t, grade: gradeHeaders(headers, { https, dev: process.env.NODE_ENV !== 'production' }) });
      } catch {
        out.push({ ...t, error: 'request failed' });
      }
    }
    setResults(out);
    const first = out.find((r): r is Extract<Result, { grade: HeaderGrade }> => 'grade' in r);
    if (first) onGrade(first.grade);
    setRunning(false);
  }, [onGrade]);

  useEffect(() => {
    void run();
  }, [run]);

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-serif text-xl font-semibold text-savora-brown-800">Security headers self-check</h2>
        <button
          type="button"
          onClick={() => void run()}
          disabled={running}
          className="inline-flex items-center gap-1.5 rounded-lg border border-savora-beige-300 px-3 py-1 text-xs font-medium text-savora-brown-700 hover:bg-savora-beige-100 disabled:opacity-50"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', running && 'animate-spin')} aria-hidden /> Re-check
        </button>
      </div>
      {!results ? (
        <div className="h-32 animate-pulse rounded-xl bg-savora-beige-100" aria-busy />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {results.map((r) => (
            <div key={r.path} className="rounded-xl border border-savora-beige-200 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-savora-brown-700">
                  {r.label} <span className="font-mono text-xs text-savora-brown-400">{r.path}</span>
                </span>
                {'grade' in r ? <Badge variant={r.grade.grade <= 'B' ? 'green' : r.grade.grade === 'C' ? 'amber' : 'red'}>Grade {r.grade.grade} ({r.grade.score})</Badge> : <Badge variant="red">error</Badge>}
              </div>
              {'grade' in r ? (
                <ul className="space-y-1 text-xs">
                  {r.grade.checks.map((c) => (
                    <li key={c.id} className="flex gap-2" title={c.detail}>
                      <span className={cn('w-9 shrink-0 font-mono font-semibold', STATUS_STYLE[c.status])}>{STATUS_ICON[c.status]}</span>
                      <span className="text-savora-brown-700">{c.label}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-red-600">{r.error}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
