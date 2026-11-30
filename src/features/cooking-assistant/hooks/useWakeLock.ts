'use client';

import { useEffect, useState } from 'react';

/**
 * Screen Wake Lock: keeps the screen on while cooking. Feature-detected; the lock is released by the browser whenever the tab is
 * hidden, so it is re-requested on `visibilitychange`. Returns `supported` and whether a lock is currently held.
 */
export function useWakeLock(enabled: boolean): { supported: boolean; active: boolean } {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled || !supported) {
      setActive(false);
      return;
    }
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const s = await navigator.wakeLock.request('screen');
        if (cancelled) {
          void s.release();
          return;
        }
        sentinel = s;
        setActive(true);
        s.addEventListener('release', () => {
          if (sentinel === s) {
            sentinel = null;
            setActive(false);
          }
        });
      } catch {
        setActive(false); // denied (battery saver, permissions policy...)
      }
    };

    void acquire();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !sentinel) void acquire();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => undefined);
      sentinel = null;
      setActive(false);
    };
  }, [enabled, supported]);

  return { supported, active };
}
