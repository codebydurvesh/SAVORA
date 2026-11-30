'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toSpeakable } from '../lib/quantity';

/** Split into sentence-sized pieces: Chrome silently stops long utterances after ~15 s. */
export function chunkForSpeech(text: string, max = 180): string[] {
  const sentences = text.split(/(?<=[.!?:;])\s+/);
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && `${cur} ${s}`.length > max) {
      out.push(cur.trim());
      cur = s;
    } else cur = `${cur} ${s}`.trim();
  }
  if (cur) out.push(cur.trim());
  // very long sentences: hard-wrap on spaces
  return out.flatMap((c) => {
    if (c.length <= max * 1.6) return [c];
    const parts: string[] = [];
    let line = '';
    for (const word of c.split(' ')) {
      if (line && `${line} ${word}`.length > max) {
        parts.push(line);
        line = word;
      } else line = `${line} ${word}`.trim();
    }
    if (line) parts.push(line);
    return parts;
  });
}

/** speechSynthesis wrapper: prefers an en-IN voice, then any English one. `speaking` lets the recogniser pause so it never hears us. */
export function useSpeechSynthesis(opts: { rate?: number } = {}) {
  const [supported, setSupported] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const token = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    setSupported(true);
    const synth = window.speechSynthesis;
    const pick = () => {
      const voices = synth.getVoices();
      voiceRef.current =
        voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en') && v.localService) ?? voices.find((v) => v.lang.startsWith('en')) ?? null;
    };
    pick();
    synth.addEventListener('voiceschanged', pick);
    return () => {
      synth.removeEventListener('voiceschanged', pick);
      synth.cancel();
    };
  }, []);

  const cancel = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    token.current++;
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return;
      window.speechSynthesis.cancel();
      const mine = ++token.current;
      const pieces = chunkForSpeech(toSpeakable(text));
      setSpeaking(true);
      pieces.forEach((piece, i) => {
        const u = new SpeechSynthesisUtterance(piece);
        if (voiceRef.current) {
          u.voice = voiceRef.current;
          u.lang = voiceRef.current.lang;
        } else u.lang = 'en-IN';
        u.rate = opts.rate ?? 1;
        const last = i === pieces.length - 1;
        u.onend = () => {
          if (last && token.current === mine) setSpeaking(false);
        };
        u.onerror = () => {
          if (token.current === mine) setSpeaking(false);
        };
        window.speechSynthesis.speak(u);
      });
    },
    [opts.rate]
  );

  return { supported, speaking, speak, cancel };
}
