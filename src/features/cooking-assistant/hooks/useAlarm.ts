'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CookTimer } from '../lib/cookReducer';

type AudioCtor = typeof AudioContext;

/**
 * Timer alarm: synthesized beeps (WebAudio oscillator, no asset files), optional Notification and vibration, and a flashing tab title.
 * Browsers only allow audio / notification permission after a user gesture, so call `unlock()` from the "Start cooking" click.
 */
export function useAlarm(ringing: CookTimer[], opts: { enabled: boolean; recipeTitle: string }) {
  const ctxRef = useRef<AudioContext | null>(null);
  const notified = useRef(new Set<string>());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');

  useEffect(() => {
    setPermission(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  }, []);

  const unlock = useCallback(() => {
    try {
      const AC: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
      if (!AC) return;
      ctxRef.current ??= new AC();
      if (ctxRef.current.state === 'suspended') void ctxRef.current.resume();
    } catch {
      /* audio unavailable: the visual alarm still works */
    }
  }, []);

  const beep = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    try {
      for (let i = 0; i < 3; i++) {
        const t0 = ctx.currentTime + i * 0.28;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = i === 2 ? 1175 : 880;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.22);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const requestNotifications = useCallback(async () => {
    if (typeof Notification === 'undefined') return 'unsupported' as const;
    try {
      const p = await Notification.requestPermission();
      setPermission(p);
      return p;
    } catch {
      return 'denied' as const;
    }
  }, []);

  const isRinging = ringing.length > 0;

  // repeating beep + vibration while something rings (auto-stops after 90 s)
  useEffect(() => {
    if (!isRinging || !opts.enabled) return;
    beep();
    try {
      navigator.vibrate?.([300, 150, 300]);
    } catch {
      /* ignore */
    }
    const id = window.setInterval(beep, 2000);
    const stop = window.setTimeout(() => window.clearInterval(id), 90_000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, [isRinging, opts.enabled, beep]);

  // one notification per ringing timer
  useEffect(() => {
    if (!opts.enabled || permission !== 'granted') return;
    for (const t of ringing) {
      if (notified.current.has(t.id)) continue;
      notified.current.add(t.id);
      try {
        new Notification(`${t.label} timer is done`, { body: opts.recipeTitle, tag: t.id, requireInteraction: true });
      } catch {
        /* Android Chrome only allows notifications through a service worker */
      }
    }
  }, [ringing, opts.enabled, opts.recipeTitle, permission]);

  // flashing tab title
  useEffect(() => {
    if (!isRinging) return;
    const original = document.title;
    let on = false;
    const id = window.setInterval(() => {
      on = !on;
      document.title = on ? 'Timer done! - SAVORA' : original;
    }, 900);
    return () => {
      window.clearInterval(id);
      document.title = original;
    };
  }, [isRinging]);

  return { unlock, test: beep, permission, requestNotifications };
}
