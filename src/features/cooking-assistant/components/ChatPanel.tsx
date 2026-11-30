'use client';

import { Loader2, Mic, MicOff, RotateCcw, Send, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Spinner } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import type { useAssistantChat } from '../hooks/useAssistantChat';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import type { Engine, RuleAnswer } from '../types';
import LoginPrompt from './LoginPrompt';
import QuickPrompts from './QuickPrompts';
import SafeText from './SafeText';

type Chat = ReturnType<typeof useAssistantChat>;

interface LocalMessage {
  key: string;
  role: 'user' | 'assistant';
  content: string;
}

function EngineBadge({ engine, interrupted }: { engine?: Engine; interrupted?: boolean }) {
  if (!engine && !interrupted) return null;
  return (
    <span className="mt-1 flex items-center gap-1.5">
      {engine && (
        <Badge variant={engine === 'ai' ? 'violet' : 'beige'} className="!px-2 !py-0.5 !text-[11px]" title={engine === 'ai' ? 'Answered by the AI model' : 'Answered from the recipe and the built-in cooking notes (AI unavailable)'}>
          {engine === 'ai' ? 'AI' : 'Smart rules'}
        </Badge>
      )}
      {interrupted && <Badge variant="amber" className="!px-2 !py-0.5 !text-[11px]">Interrupted</Badge>}
    </span>
  );
}

/** Push-to-talk dictation into the composer (Web Speech only; hidden where unsupported). */
function DictateButton({ onText }: { onText: (t: string) => void }) {
  const rec = useSpeechRecognition({ continuous: false, paused: false, onFinal: onText });
  if (!rec.supported) return null;
  return (
    <button
      type="button"
      onClick={rec.listening ? rec.stop : rec.start}
      aria-label={rec.listening ? 'Stop dictation' : 'Dictate your question'}
      aria-pressed={rec.listening}
      title={rec.error ?? (rec.listening ? 'Listening...' : 'Dictate')}
      className={cn('rounded-xl p-2.5 transition-colors', rec.listening ? 'animate-pulse bg-red-50 text-red-500' : 'text-savora-brown-500 hover:bg-savora-beige-100')}
    >
      {rec.listening ? <MicOff className="h-5 w-5" aria-hidden /> : <Mic className="h-5 w-5" aria-hidden />}
    </button>
  );
}

export interface ChatPanelProps {
  chat: Chat;
  prompts: string[];
  /** answers for guests (client-side rules); omit to show only the login prompt */
  guestAnswer?: (question: string) => RuleAnswer | null;
  /** optional content shown above the messages (e.g. the technique lookup) */
  guestExtras?: React.ReactNode;
  onReply?: (text: string) => void;
  placeholder?: string;
  emptyTitle?: string;
  emptyText?: string;
  /** prefill (and optionally send) a prompt once, e.g. from the RecipeDetailSlot event */
  initialPrompt?: { id: number; text: string; send: boolean } | null;
  className?: string;
}

/** Message list + composer. The conversation state lives in the parent's `useAssistantChat`, so voice and quick prompts can drive it. */
export default function ChatPanel({ chat, prompts, guestAnswer, guestExtras, onReply, placeholder, emptyTitle, emptyText, initialPrompt, className }: ChatPanelProps) {
  const { user, loading: authLoading } = useAuth();
  const authed = !!user;
  const [input, setInput] = useState('');
  const [guestMessages, setGuestMessages] = useState<(LocalMessage & { engine?: Engine })[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const handledPrompt = useRef<number | null>(null);

  const messages = chat.messages;
  const busy = chat.busy;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, guestMessages, chat.status]);

  const submit = useCallback(
    async (text: string) => {
      const q = text.trim();
      if (!q || busy) return;
      setInput('');
      if (authed) {
        const reply = await chat.send(q);
        if (reply) onReply?.(reply);
        return;
      }
      const answer = guestAnswer?.(q);
      const key = String(Date.now());
      setGuestMessages((m) => [
        ...m,
        { key: `${key}u`, role: 'user', content: q },
        { key: `${key}a`, role: 'assistant', content: answer ? answer.text : 'Log in to ask the AI sous-chef anything. Meanwhile I can look up techniques and amounts for this recipe.', engine: answer ? 'rules' : undefined },
      ]);
      if (answer) onReply?.(answer.text);
    },
    [authed, busy, chat, guestAnswer, onReply]
  );

  useEffect(() => {
    if (!initialPrompt || handledPrompt.current === initialPrompt.id || authLoading) return;
    handledPrompt.current = initialPrompt.id;
    if (initialPrompt.send) void submit(initialPrompt.text);
    else setInput(initialPrompt.text);
  }, [initialPrompt, authLoading, submit]);

  const showGuest = !authed && !authLoading;
  const list = authed ? messages : guestMessages;
  const last = messages[messages.length - 1];

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite" aria-busy={busy}>
        {showGuest && <LoginPrompt compact className="mb-2" />}
        {showGuest && guestExtras}
        {authLoading || (authed && chat.status === 'loading') ? (
          <Spinner size="sm" className="py-6" label="Loading conversation" />
        ) : list.length === 0 ? (
          <div className="py-6 text-center">
            <p className="font-serif text-lg font-semibold text-savora-brown-700">{emptyTitle ?? 'Ask me anything about cooking'}</p>
            <p className="mx-auto mt-1 max-w-xs text-sm text-savora-brown-500">{emptyText ?? 'Substitutions, timings, techniques, doneness and storage.'}</p>
          </div>
        ) : (
          list.map((m) => {
            const ui = m as Partial<Chat['messages'][number]> & LocalMessage & { engine?: Engine };
            const mine = m.role === 'user';
            return (
              <div key={m.key} className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
                <div
                  className={cn(
                    'max-w-[88%] rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed',
                    mine ? 'rounded-br-md bg-savora-green-500 text-white' : ui.notice ? 'rounded-bl-md border border-amber-200 bg-amber-50 text-amber-800' : 'rounded-bl-md bg-white text-savora-brown-700 shadow-soft'
                  )}
                >
                  {mine ? (
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  ) : ui.streaming && !m.content ? (
                    <span className="inline-flex items-center gap-2 text-savora-brown-400"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Thinking...</span>
                  ) : (
                    <SafeText text={m.content} />
                  )}
                </div>
                {!mine && !ui.notice && !ui.streaming && <EngineBadge engine={ui.meta?.engine ?? ui.engine} interrupted={ui.meta?.interrupted} />}
              </div>
            );
          })
        )}
        {authed && chat.status === 'error' && last?.role === 'assistant' && (
          <div className="flex justify-center">
            <button type="button" onClick={() => void chat.retry()} className="inline-flex items-center gap-1.5 rounded-full border border-savora-beige-300 bg-white px-3 py-1.5 text-sm text-savora-brown-600 hover:bg-savora-beige-100">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Retry
            </button>
          </div>
        )}
        {authed && chat.engine === 'rules' && !busy && list.length > 0 && (
          <p className="text-center text-xs text-savora-brown-400">The AI is resting, so I answered from this recipe and my built-in cooking notes.</p>
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-savora-beige-200 bg-savora-beige-50/60 px-3 pb-3 pt-2">
        <QuickPrompts prompts={prompts} onPick={(p) => void submit(p)} disabled={busy} className="mb-2" />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(input);
          }}
          className="flex items-end gap-2"
        >
          <div className="relative flex-1">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, 600))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submit(input);
                }
              }}
              rows={1}
              maxLength={600}
              placeholder={placeholder ?? 'Ask a cooking question...'}
              aria-label="Your question"
              className="max-h-28 min-h-[46px] w-full resize-none rounded-xl border border-savora-beige-300 bg-white px-4 py-3 pr-14 text-[15px] text-savora-brown-800 placeholder-savora-brown-400 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-savora-green-400"
            />
            {input.length > 450 && <span className="absolute bottom-1 right-3 text-[10px] text-savora-brown-400">{input.length}/600</span>}
          </div>
          <DictateButton onText={(t) => setInput((v) => `${v}${v ? ' ' : ''}${t}`.slice(0, 600))} />
          {busy ? (
            <button type="button" onClick={chat.stop} aria-label="Stop generating" className="rounded-xl bg-savora-brown-600 p-3 text-white hover:bg-savora-brown-700">
              <Square className="h-5 w-5" aria-hidden />
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()} aria-label="Send" className="rounded-xl bg-savora-green-500 p-3 text-white transition-colors hover:bg-savora-green-600 disabled:opacity-40">
              <Send className="h-5 w-5" aria-hidden />
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
