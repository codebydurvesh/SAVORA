'use client';

import { AlarmClock, BellRing, Pause, Play, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { remainingSec, type CookAction, type CookTimer, MAX_TIMERS } from '../lib/cookReducer';
import { formatClock } from '../lib/timerExtractor';
import { cn } from '@/lib/utils';

function Ring({ fraction, ringing }: { fraction: number; ringing: boolean }) {
  const r = 14;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0 -rotate-90" aria-hidden>
      <circle cx="18" cy="18" r={r} fill="none" strokeWidth="4" className="stroke-savora-beige-200" />
      <circle
        cx="18"
        cy="18"
        r={r}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, Math.max(0, fraction)))}
        className={ringing ? 'stroke-red-500' : 'stroke-savora-green-500'}
      />
    </svg>
  );
}

/** Running timers (several at once), the ringing banner, and a small "add timer" control. `now` comes from `useTimerEngine`. */
export default function TimerDock({
  timers,
  now,
  dispatch,
  stepIndex,
  onUnlockAudio,
}: {
  timers: CookTimer[];
  now: number;
  dispatch: (a: CookAction) => void;
  stepIndex: number;
  onUnlockAudio: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [minutes, setMinutes] = useState('5');
  const ringing = timers.filter((t) => t.status === 'ringing');

  const add = (seconds: number, label = 'Timer') => {
    onUnlockAudio();
    dispatch({ type: 'ADD_TIMER', timer: { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, label, stepIndex, totalSec: seconds }, now: Date.now() });
    setAdding(false);
  };

  return (
    <div className="space-y-2" aria-label="Timers">
      {ringing.map((t) => (
        <div key={t.id} role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-red-500 p-4 text-white shadow-soft-lg motion-safe:animate-pulse">
          <BellRing className="h-6 w-6 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t.label} is done</p>
            <p className="text-sm text-red-100">Step {t.stepIndex + 1}. Check it now; add a minute if it needs longer.</p>
          </div>
          <div className="flex gap-2">
            {t.sidesLeft ? (
              <button type="button" onClick={() => dispatch({ type: 'NEXT_SIDE', id: t.id, now: Date.now() })} className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-red-600">
                Start side 2
              </button>
            ) : null}
            <button type="button" onClick={() => dispatch({ type: 'ADD_TIME', id: t.id, seconds: 120, now: Date.now() })} className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold hover:bg-red-700">
              +2 min
            </button>
            <button type="button" onClick={() => dispatch({ type: 'DISMISS_TIMER', id: t.id })} className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-red-600">
              Dismiss
            </button>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-stretch gap-2">
        {timers
          .filter((t) => t.status !== 'ringing')
          .map((t) => {
            const left = remainingSec(t, now);
            return (
              <div key={t.id} className="flex items-center gap-2 rounded-2xl bg-white py-2 pl-2 pr-1.5 shadow-soft" data-testid="timer-chip">
                <Ring fraction={1 - left / Math.max(1, t.totalSec)} ringing={false} />
                <div className="min-w-[4.5rem]">
                  <p className="max-w-[9rem] truncate text-xs font-medium text-savora-brown-500">{t.label}</p>
                  <p className={cn('font-mono text-lg font-semibold tabular-nums text-savora-brown-800', t.status === 'paused' && 'opacity-60')}>{formatClock(left)}</p>
                </div>
                <div className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => dispatch(t.status === 'paused' ? { type: 'RESUME_TIMER', id: t.id, now: Date.now() } : { type: 'PAUSE_TIMER', id: t.id, now: Date.now() })}
                    aria-label={t.status === 'paused' ? `Resume ${t.label} timer` : `Pause ${t.label} timer`}
                    className="rounded p-1 text-savora-brown-500 hover:bg-savora-beige-100"
                  >
                    {t.status === 'paused' ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
                  </button>
                  <button type="button" onClick={() => dispatch({ type: 'ADD_TIME', id: t.id, seconds: 60, now: Date.now() })} aria-label={`Add one minute to ${t.label} timer`} className="rounded p-1 text-savora-brown-500 hover:bg-savora-beige-100">
                    <Plus className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <button type="button" onClick={() => dispatch({ type: 'DISMISS_TIMER', id: t.id })} aria-label={`Remove ${t.label} timer`} className="self-start rounded p-1 text-savora-brown-400 hover:bg-savora-beige-100">
                  <X className="h-4 w-4" aria-hidden />
                </button>
              </div>
            );
          })}

        {adding ? (
          <div className="flex items-center gap-1.5 rounded-2xl bg-white p-2 shadow-soft">
            {[1, 5, 10].map((m) => (
              <button key={m} type="button" onClick={() => add(m * 60)} className="rounded-lg bg-savora-beige-100 px-2.5 py-1.5 text-sm font-medium text-savora-brown-600 hover:bg-savora-beige-200">
                {m}m
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={600}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              aria-label="Custom minutes"
              className="w-16 rounded-lg border border-savora-beige-300 px-2 py-1.5 text-sm"
            />
            <button type="button" onClick={() => add(Math.min(600, Math.max(1, Number(minutes) || 1)) * 60)} className="rounded-lg bg-savora-green-500 px-3 py-1.5 text-sm font-medium text-white">
              Start
            </button>
            <button type="button" onClick={() => setAdding(false)} aria-label="Cancel" className="rounded p-1 text-savora-brown-400">
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        ) : (
          timers.filter((t) => t.status !== 'ringing').length < MAX_TIMERS && (
            <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-dashed border-savora-beige-300 px-3 py-2 text-sm font-medium text-savora-brown-500 hover:border-savora-green-300 hover:text-savora-green-600">
              <AlarmClock className="h-4 w-4" aria-hidden /> Add timer
            </button>
          )
        )}
      </div>
    </div>
  );
}
