'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@/lib/client/api';
import { getSession, listSessions, streamChat } from '../client';
import type { ChatMessageDTO, Engine, Surface } from '../types';

export type ChatStatus = 'idle' | 'loading' | 'streaming' | 'error';

export interface UiMessage extends ChatMessageDTO {
  /** client-only id for React keys */
  key: string;
  /** a local notice (blocked message, error): never sent to or stored by the server */
  notice?: boolean;
  streaming?: boolean;
}

export interface ChatOptions {
  surface: Surface;
  /** attach the conversation to this recipe (server reads it; cook-mode and recipe pages) */
  recipeId?: string;
  /** only logged-in users can chat: guests never hit the API */
  enabled: boolean;
  /** called at send time: the current cook step and servings */
  getContext?: () => { stepIndex?: number; servings?: number };
  /** resume the latest conversation for this scope on mount */
  resume?: boolean;
}

let counter = 0;
const nextKey = () => `m${++counter}`;
const fromDto = (m: ChatMessageDTO): UiMessage => ({ ...m, key: m._id ?? nextKey() });

/** Friendly text for API failures (rendered as a notice bubble). */
function describeError(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.status === 400) return err.message;
    if (err.status === 401) return 'Please log in again to keep chatting.';
    if (err.status === 429) return 'You are sending messages quickly. Wait a few seconds and try again.';
    if (err.status === 404) return 'That conversation or recipe is no longer available. Start a new chat.';
    return err.message || 'Something went wrong. Please try again.';
  }
  return 'Could not reach the assistant. Check your connection and try again.';
}

export function useAssistantChat(options: ChatOptions) {
  const { surface, recipeId, enabled, resume = true } = options;
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [engine, setEngine] = useState<Engine | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const optsRef = useRef(options);
  optsRef.current = options;
  const sessionRef = useRef<string | null>(null);
  sessionRef.current = sessionId;
  const abortRef = useRef<AbortController | null>(null);
  const lastUserText = useRef<string>('');

  // resume the latest conversation of this scope (recipe or general)
  useEffect(() => {
    setMessages([]);
    setSessionId(null);
    setError(null);
    setEngine(null);
    if (!enabled || !resume) return;
    let cancelled = false;
    setStatus('loading');
    listSessions({ expand: 'latest', limit: 1, ...(recipeId ? { recipeId } : { scope: 'general' as const }) })
      .then((data) => {
        if (cancelled) return;
        if (data.latest) {
          setSessionId(data.latest._id);
          setMessages(data.latest.messages.map(fromDto));
          const last = [...data.latest.messages].reverse().find((m) => m.role === 'assistant');
          if (last?.meta) setEngine(last.meta.engine);
        }
        setStatus('idle');
      })
      .catch(() => {
        if (!cancelled) setStatus('idle'); // history is a convenience; chatting still works
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, recipeId, resume, surface]);

  const send = useCallback(async (text: string): Promise<string | null> => {
    const message = text.trim();
    if (!message || abortRef.current) return null;
    lastUserText.current = message;
    const userMsg: UiMessage = { key: nextKey(), role: 'user', content: message };
    const botKey = nextKey();
    setMessages((m) => [...m.filter((x) => !x.notice), userMsg, { key: botKey, role: 'assistant', content: '', streaming: true }]);
    setStatus('streaming');
    setError(null);

    const controller = new AbortController();
    abortRef.current = controller;
    const ctx = optsRef.current.getContext?.() ?? {};

    // batch chunk updates into one render per animation frame
    let buffer = '';
    let raf = 0;
    const flush = () => {
      raf = 0;
      if (!buffer) return;
      const piece = buffer;
      buffer = '';
      setMessages((m) => m.map((x) => (x.key === botKey ? { ...x, content: x.content + piece } : x)));
    };

    try {
      const result = await streamChat(
        {
          message,
          sessionId: sessionRef.current ?? undefined,
          recipeId: sessionRef.current ? undefined : optsRef.current.recipeId,
          stepIndex: ctx.stepIndex,
          servings: ctx.servings,
          surface: optsRef.current.surface,
        },
        {
          signal: controller.signal,
          onChunk: (piece) => {
            buffer += piece;
            if (!raf) raf = requestAnimationFrame(flush);
          },
          onMeta: (meta) => {
            if (meta.sessionId) {
              sessionRef.current = meta.sessionId;
              setSessionId(meta.sessionId);
            }
            setEngine(meta.engine);
          },
        }
      );
      if (raf) cancelAnimationFrame(raf);
      flush();
      setMessages((m) => {
        if (!result.text && result.interrupted) return m.filter((x) => x.key !== botKey);
        return m.map((x) =>
          x.key === botKey ? { ...x, streaming: false, meta: { engine: result.engine, ...(result.interrupted ? { interrupted: true } : {}) } } : x
        );
      });
      if (!result.text && result.interrupted) setError('The connection was interrupted. Try again.');
      setStatus(result.interrupted ? 'error' : 'idle');
      if (result.interrupted) setError(result.text ? 'The answer was interrupted.' : 'The connection was interrupted. Try again.');
      return result.text || null;
    } catch (err) {
      if (raf) cancelAnimationFrame(raf);
      setMessages((m) => [...m.filter((x) => x.key !== botKey), { key: nextKey(), role: 'assistant', content: describeError(err), notice: true }]);
      setStatus('error');
      setError(describeError(err));
      return null;
    } finally {
      abortRef.current = null;
    }
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const retry = useCallback(() => (lastUserText.current ? send(lastUserText.current) : Promise.resolve(null)), [send]);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setSessionId(null);
    sessionRef.current = null;
    setError(null);
    setEngine(null);
    setStatus('idle');
  }, []);

  const loadSession = useCallback(async (id: string) => {
    setStatus('loading');
    try {
      const { session } = await getSession(id);
      setSessionId(session._id);
      sessionRef.current = session._id;
      setMessages(session.messages.map(fromDto));
      setError(null);
      const last = [...session.messages].reverse().find((m) => m.role === 'assistant');
      setEngine(last?.meta?.engine ?? null);
      setStatus('idle');
    } catch (err) {
      setError(describeError(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { messages, status, engine, sessionId, error, send, stop, retry, reset, loadSession, busy: status === 'streaming' };
}
