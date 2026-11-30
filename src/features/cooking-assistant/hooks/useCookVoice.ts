'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseIntent, shouldAct, type ListenMode, type ParsedIntent } from '../lib/intentParser';
import type { VoiceMode } from './useCookPrefs';
import { useRecorderFallback } from './useRecorderFallback';
import { useSpeechRecognition } from './useSpeechRecognition';

export type VoiceProvider = 'webspeech' | 'whisper' | 'none';

/**
 * Voice control: Web Speech API when available, otherwise MediaRecorder -> Whisper (login required). Transcripts go through the intent
 * parser; hands-free mode only acts on commands (or wake-word questions). Recognition is paused while the app speaks (`speaking`).
 */
export function useCookVoice(opts: { mode: VoiceMode; speaking: boolean; authed: boolean; active: boolean; onIntent: (p: ParsedIntent) => void }) {
  const { mode, speaking, authed, active, onIntent } = opts;
  const [heard, setHeard] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const onIntentRef = useRef(onIntent);
  onIntentRef.current = onIntent;

  const webspeechHandsFree = mode === 'handsfree';
  // hands-free gating applies only to the Web Speech provider (the Whisper fallback is always push-to-talk)
  const gateRef = useRef<ListenMode>('push');

  const handleText = useCallback(
    (text: string) => {
      const parsed = parseIntent(text);
      setHeard(text);
      if (shouldAct(parsed, gateRef.current)) {
        setNote(null);
        onIntentRef.current(parsed);
      } else if (parsed.intent.type === 'unknown') {
        setNote(`Didn't understand "${text}". Try "next", "back", "repeat" or "start timer".`);
      } else {
        setNote('Say "Savora" first when you ask a question in hands-free mode.');
      }
    },
    []
  );

  const sr = useSpeechRecognition({ continuous: webspeechHandsFree, paused: speaking, onFinal: handleText });
  const rec = useRecorderFallback({ onTranscript: handleText, onError: setNote });

  const provider: VoiceProvider = sr.supported ? 'webspeech' : rec.supported && authed ? 'whisper' : 'none';
  gateRef.current = webspeechHandsFree && provider === 'webspeech' ? 'handsfree' : 'push';
  const listening = provider === 'webspeech' ? sr.listening : rec.state === 'recording';
  const busy = provider === 'whisper' && rec.state === 'transcribing';

  // hands-free: start automatically while cooking, stop when the mode or phase changes
  useEffect(() => {
    if (provider !== 'webspeech') return;
    if (active && mode === 'handsfree') sr.start();
    else if (mode !== 'push') sr.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start/stop are stable
  }, [mode, active, provider]);

  // transient notes fade away
  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 6000);
    return () => window.clearTimeout(id);
  }, [note]);

  const toggle = useCallback(() => {
    if (provider === 'webspeech') (sr.listening ? sr.stop : sr.start)();
    else if (provider === 'whisper') (rec.state === 'recording' ? rec.stop : rec.start)();
  }, [provider, sr, rec]);

  return {
    provider,
    supported: provider !== 'none',
    listening,
    busy,
    level: rec.level,
    interim: sr.interim,
    heard,
    note: sr.error ?? note,
    toggle,
    clearNote: () => setNote(null),
  };
}
