'use client';

import { useEffect, useState } from 'react';
import type { CookAction, CookTimer } from '../lib/cookReducer';

/** Current epoch ms, refreshed every `ms` while `active`; also refreshes immediately when the tab becomes visible again (throttling catch-up). */
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), ms);
    const onVisible = () => setNow(Date.now());
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [active, ms]);
  return now;
}

/** Drives running timers: one interval while any timer runs; marks a timer as ringing when `now >= endAt`. Returns `now` for rendering. */
export function useTimerEngine(timers: CookTimer[], dispatch: (a: CookAction) => void): number {
  const running = timers.some((t) => t.status === 'running');
  const now = useNow(running);
  useEffect(() => {
    for (const t of timers) {
      if (t.status === 'running' && t.endAt !== null && t.endAt <= now) dispatch({ type: 'RING', id: t.id });
    }
  }, [now, timers, dispatch]);
  return now;
}
