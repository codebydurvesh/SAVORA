'use client';

import { Ear, Loader2, Mic, MicOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { VoiceProvider } from '../hooks/useCookVoice';
import type { VoiceMode } from '../hooks/useCookPrefs';

/**
 * Mic control for cook mode. Push-to-talk toggles one utterance; hands-free keeps listening for commands. The ring grows with the input
 * level when the Whisper fallback is recording.
 */
export default function VoiceButton({
  provider,
  mode,
  listening,
  busy,
  level,
  onToggle,
  onMode,
}: {
  provider: VoiceProvider;
  mode: VoiceMode;
  listening: boolean;
  busy: boolean;
  level: number;
  onToggle: () => void;
  onMode: (mode: VoiceMode) => void;
}) {
  if (provider === 'none') {
    return (
      <button
        type="button"
        disabled
        title="Voice needs Chrome, Edge or Safari. Log in to use the recording fallback in other browsers."
        aria-label="Voice control unavailable in this browser"
        className="rounded-xl p-2.5 text-savora-brown-300"
      >
        <MicOff className="h-5 w-5" aria-hidden />
      </button>
    );
  }
  const handsFree = mode === 'handsfree';
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={listening}
        aria-label={listening ? 'Stop listening' : handsFree ? 'Resume hands-free listening' : 'Speak a command (push to talk)'}
        title="Press M"
        className={cn('relative rounded-xl p-2.5 transition-colors', listening ? 'bg-red-50 text-red-500' : 'text-savora-brown-600 hover:bg-savora-beige-100')}
      >
        {listening && (
          <span aria-hidden className="absolute inset-0 rounded-xl ring-2 ring-red-300 motion-safe:animate-pulse" style={{ transform: `scale(${1 + level * 0.35})` }} />
        )}
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Mic className="relative h-5 w-5" aria-hidden />}
      </button>
      {provider === 'webspeech' && (
        <button
          type="button"
          onClick={() => onMode(handsFree ? 'push' : 'handsfree')}
          aria-pressed={handsFree}
          title={handsFree ? 'Hands-free: listening for commands. Say "Savora" before questions.' : 'Turn on hands-free listening'}
          className={cn('hidden items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors sm:inline-flex', handsFree ? 'bg-savora-green-100 text-savora-green-700' : 'text-savora-brown-500 hover:bg-savora-beige-100')}
        >
          <Ear className="h-4 w-4" aria-hidden /> Hands-free
        </button>
      )}
    </div>
  );
}
