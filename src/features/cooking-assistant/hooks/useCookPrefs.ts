'use client';

import { useCallback, useEffect, useState } from 'react';

export type VoiceMode = 'off' | 'push' | 'handsfree';

export interface CookPrefs {
  /** 0 = large, 1 = larger, 2 = largest */
  textScale: 0 | 1 | 2;
  readAloud: boolean;
  wakeLock: boolean;
  alerts: boolean;
  voice: VoiceMode;
}

export const DEFAULT_PREFS: CookPrefs = { textScale: 1, readAloud: false, wakeLock: true, alerts: false, voice: 'off' };
const KEY = 'savora:cook:prefs';

/** Cook-mode preferences persisted in localStorage (wrapped in try/catch: private mode and blocked storage must not break cooking). */
export function useCookPrefs(): [CookPrefs, (patch: Partial<CookPrefs>) => void] {
  const [prefs, setPrefs] = useState<CookPrefs>(DEFAULT_PREFS);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<CookPrefs>) });
    } catch {
      /* use defaults */
    }
  }, []);

  const update = useCallback((patch: Partial<CookPrefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  return [prefs, update];
}
