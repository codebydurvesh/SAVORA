'use client';

import { useId, useMemo, useState } from 'react';
import { Thermometer, Timer } from 'lucide-react';
import { getGlossaryEntry, findTerms } from '../lib/glossaryMatcher';
import { formatClock } from '../lib/timerExtractor';
import type { TempSpec, TimerSpec } from '../types';
import { cn } from '@/lib/utils';

/** A technique term with an accessible tooltip (hover, keyboard focus and tap all open it). */
export function GlossaryTerm({ termId, children }: { termId: string; children: string }) {
  const entry = getGlossaryEntry(termId);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!entry) return <>{children}</>;
  return (
    <span className="relative inline-block" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        className="cursor-help rounded-sm border-b-2 border-dotted border-savora-green-400 text-inherit hover:bg-savora-green-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400"
      >
        {children}
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="absolute left-0 top-full z-30 mt-2 w-64 rounded-xl bg-savora-brown-800 p-3 text-left font-sans text-sm font-normal leading-snug text-white shadow-soft-lg sm:w-72"
        >
          <span className="mb-1 block font-semibold text-savora-beige-200">{entry.term}</span>
          {entry.definition}
        </span>
      )}
    </span>
  );
}

interface Decoration {
  start: number;
  end: number;
  node: (key: string) => React.ReactNode;
}

/**
 * Step text with three kinds of inline decoration: technique glossary terms (tooltips), timer chips (click to start) and temperature badges.
 * Decorations never overlap (timers and temperatures win over glossary matches). Rendered as React nodes, never as HTML.
 */
export default function GlossaryText({
  text,
  timers,
  temps,
  onStartTimer,
  className,
}: {
  text: string;
  timers?: TimerSpec[];
  temps?: TempSpec[];
  onStartTimer?: (t: TimerSpec) => void;
  className?: string;
}) {
  const parts = useMemo(() => {
    const decos: Decoration[] = [];
    for (const t of timers ?? []) {
      decos.push({
        start: t.start,
        end: t.end,
        node: (key) => (
          <button
            key={key}
            type="button"
            onClick={() => onStartTimer?.(t)}
            disabled={!onStartTimer}
            title={`Start a ${formatClock(t.lowSec)} timer`}
            className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-savora-green-100 px-2.5 py-0.5 align-baseline text-[0.8em] font-semibold text-savora-green-700 transition-colors hover:bg-savora-green-200 disabled:cursor-default"
          >
            <Timer className="h-[0.85em] w-[0.85em]" aria-hidden />
            {t.text}
          </button>
        ),
      });
    }
    for (const t of temps ?? []) {
      decos.push({
        start: t.start,
        end: t.end,
        node: (key) => (
          <span key={key} className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 align-baseline text-[0.8em] font-semibold text-amber-800">
            <Thermometer className="h-[0.85em] w-[0.85em]" aria-hidden />
            {t.approx ? `about ${t.c}°C / ${t.f}°F` : `${t.c}°C / ${t.f}°F`}
          </span>
        ),
      });
    }
    const taken = decos.slice();
    for (const m of findTerms(text)) {
      if (taken.some((d) => m.start < d.end && m.end > d.start)) continue;
      decos.push({
        start: m.start,
        end: m.end,
        node: (key) => (
          <GlossaryTerm key={key} termId={m.termId}>
            {text.slice(m.start, m.end)}
          </GlossaryTerm>
        ),
      });
    }
    decos.sort((a, b) => a.start - b.start);
    const out: React.ReactNode[] = [];
    let pos = 0;
    decos.forEach((d, i) => {
      if (d.start < pos) return;
      if (d.start > pos) out.push(text.slice(pos, d.start));
      out.push(d.node(`d${i}`));
      pos = d.end;
    });
    if (pos < text.length) out.push(text.slice(pos));
    return out;
  }, [text, timers, temps, onStartTimer]);

  return <span className={cn(className)}>{parts}</span>;
}
