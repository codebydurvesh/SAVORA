'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { transcribe } from '../client';

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const SPEECH_RMS = 0.04; // start-of-speech threshold
const SILENCE_RMS = 0.02; // hysteresis: below this counts as silence
const MAX_MS = 8000;
const NO_SPEECH_MS = 4000;
const SILENCE_MS = 1000;

export type RecorderState = 'idle' | 'recording' | 'transcribing';

/**
 * Whisper fallback for browsers without the Web Speech API (Firefox, some in-app browsers): MediaRecorder captures one utterance, an
 * AnalyserNode computes the RMS level (voice-activity detection with hysteresis) to stop after ~1 s of silence, and the clip is sent to
 * POST /api/assistant/transcribe. Push-to-talk only (continuous listening would burn the Whisper quota).
 */
export function useRecorderFallback(opts: { onTranscript: (text: string) => void; onError?: (message: string) => void }) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<RecorderState>('idle');
  const [level, setLevel] = useState(0);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setSupported(typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined');
  }, []);

  const start = useCallback(async () => {
    if (state !== 'idle') return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      optsRef.current.onError?.('Microphone access was blocked.');
      return;
    }
    const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const ctx = AC ? new AC() : null;
    const analyser = ctx?.createAnalyser();
    if (ctx && analyser) {
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
    }

    const startedAt = Date.now();
    let heardSpeech = false;
    let silentSince: number | null = null;
    let raf = 0;
    let finished = false;
    const buf = new Uint8Array(analyser?.fftSize ?? 0);

    const cleanup = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => undefined);
      setLevel(0);
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      if (recorder.state !== 'inactive') recorder.stop();
    };
    stopRef.current = finish;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      cleanup();
      stopRef.current = null;
      if (!heardSpeech || chunks.length === 0) {
        setState('idle');
        optsRef.current.onError?.("I didn't hear anything. Try again.");
        return;
      }
      setState('transcribing');
      try {
        const text = await transcribe(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
        if (text) optsRef.current.onTranscript(text);
        else optsRef.current.onError?.("I didn't catch that. Try again.");
      } catch (err) {
        optsRef.current.onError?.(err instanceof Error ? err.message : 'Voice transcription failed.');
      } finally {
        setState('idle');
      }
    };

    const tick = () => {
      if (finished) return;
      const now = Date.now();
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        setLevel(Math.min(1, rms * 6));
        if (rms > SPEECH_RMS) {
          heardSpeech = true;
          silentSince = null;
        } else if (heardSpeech && rms < SILENCE_RMS) {
          silentSince ??= now;
          if (now - silentSince > SILENCE_MS) return finish();
        }
      }
      if (now - startedAt > MAX_MS || (!heardSpeech && now - startedAt > NO_SPEECH_MS)) {
        // without an analyser (no AudioContext) we cannot detect speech: assume yes and let the server decide
        if (!analyser) heardSpeech = true;
        return finish();
      }
      raf = requestAnimationFrame(tick);
    };

    recorder.start();
    setState('recording');
    raf = requestAnimationFrame(tick);
  }, [state]);

  const stop = useCallback(() => stopRef.current?.(), []);
  useEffect(() => () => stopRef.current?.(), []);

  return { supported, state, level, start, stop };
}
