'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Minimal Web Speech API types (not in TypeScript's DOM lib). */
interface RecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: { transcript: string; confidence: number };
}
interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onresult: ((e: RecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface SpeechRecognitionOptions {
  lang?: string;
  /** keep listening and restart automatically (hands-free) */
  continuous: boolean;
  /** pause while the app is speaking so it does not hear itself */
  paused: boolean;
  onFinal: (transcript: string) => void;
}

/**
 * Web Speech API recognition. Chrome ends a session after silence, so in continuous mode `onend` restarts it (capped at 5 restarts per
 * 10 s to avoid a hot loop). `paused` aborts recognition and resumes it afterwards. Errors never throw: `error` carries a short user hint.
 */
export function useSpeechRecognition(opts: SpeechRecognitionOptions) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<RecognitionLike | null>(null);
  const wantRef = useRef(false);
  const pausedRef = useRef(opts.paused);
  const optsRef = useRef(opts);
  const restarts = useRef<number[]>([]);
  optsRef.current = opts;

  useEffect(() => setSupported(getCtor() !== null), []);

  const begin = useCallback(() => {
    const C = getCtor();
    if (!C || !wantRef.current || pausedRef.current) return;
    try {
      recRef.current?.abort();
    } catch {
      /* ignore */
    }
    const rec = new C();
    rec.lang = optsRef.current.lang ?? 'en-IN';
    rec.continuous = optsRef.current.continuous;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => setListening(true);
    rec.onresult = (e) => {
      let interimText = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) {
          const text = t.trim();
          if (text) optsRef.current.onFinal(text);
          setInterim('');
        } else interimText += t;
      }
      if (interimText) setInterim(interimText);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wantRef.current = false;
        setError('Microphone access was blocked. Allow it in your browser settings to use voice.');
      } else if (e.error === 'audio-capture') {
        wantRef.current = false;
        setError('No microphone found.');
      } else if (e.error === 'network') {
        setError('Voice recognition needs an internet connection.');
      }
      // 'no-speech' and 'aborted' are normal
    };
    rec.onend = () => {
      setListening(false);
      setInterim('');
      if (wantRef.current && optsRef.current.continuous && !pausedRef.current) {
        const now = Date.now();
        restarts.current = restarts.current.filter((t) => now - t < 10_000);
        if (restarts.current.length >= 5) {
          wantRef.current = false;
          setError('Voice recognition keeps stopping. Tap the mic to try again.');
          return;
        }
        restarts.current.push(now);
        window.setTimeout(begin, 250);
      } else if (!optsRef.current.continuous) {
        wantRef.current = false;
      }
    };
    recRef.current = rec;
    try {
      rec.start();
    } catch {
      /* already started */
    }
  }, []);

  const start = useCallback(() => {
    setError(null);
    wantRef.current = true;
    restarts.current = [];
    begin();
  }, [begin]);

  const stop = useCallback(() => {
    wantRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
    setInterim('');
  }, []);

  // pause while speaking, resume afterwards (300 ms tail so the end of our own voice is not picked up)
  useEffect(() => {
    pausedRef.current = opts.paused;
    if (opts.paused) {
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
      return;
    }
    if (wantRef.current) {
      const id = window.setTimeout(begin, 300);
      return () => window.clearTimeout(id);
    }
  }, [opts.paused, begin]);

  useEffect(
    () => () => {
      wantRef.current = false;
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
    },
    []
  );

  return { supported, listening, interim, error, start, stop };
}
