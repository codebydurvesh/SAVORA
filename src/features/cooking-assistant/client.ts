/**
 * Browser fetchers for the assistant API.
 *
 * `streamChat` is our own fetch loop (instead of `apiStream`) because we need the response HEADERS (session id and engine) and a
 * non-throwing "interrupted" result: a stream that dies half-way keeps its partial text, the UI offers Retry.
 */
import { ApiClientError, UNAUTHORIZED_EVENT, apiFetch } from '@/lib/client/api';
import type { ChatRequest, Engine, SessionDTO, SessionSummary } from './types';

export interface StreamResult {
  sessionId: string | null;
  engine: Engine;
  text: string;
  /** true when the stream ended early (network drop, upstream failure, user pressed Stop) */
  interrupted: boolean;
}

async function envelopeError(res: Response): Promise<ApiClientError> {
  let json: { message?: string; errors?: Record<string, string[]> } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return new ApiClientError(res.status, json?.message || res.statusText || 'Request failed', json?.errors);
}

export async function streamChat(
  req: ChatRequest,
  handlers: { onChunk: (text: string) => void; onMeta?: (meta: { sessionId: string | null; engine: Engine }) => void; signal?: AbortSignal }
): Promise<StreamResult> {
  const doFetch = () =>
    fetch('/api/assistant/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'text/plain' },
      body: JSON.stringify(req),
      signal: handlers.signal,
    });

  let res = await doFetch();
  if (res.status === 401) {
    try {
      await apiFetch('/auth/refresh', { method: 'POST' });
      res = await doFetch();
    } catch {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
  }
  if (!res.ok) throw await envelopeError(res);

  const sessionId = res.headers.get('X-Session-Id');
  const engine: Engine = res.headers.get('X-Assistant-Engine') === 'rules' ? 'rules' : 'ai';
  handlers.onMeta?.({ sessionId, engine });

  let text = '';
  let interrupted = false;
  if (!res.body) {
    text = await res.text();
    if (text) handlers.onChunk(text);
    return { sessionId, engine, text, interrupted };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const piece = decoder.decode(value, { stream: true });
      if (piece) {
        text += piece;
        handlers.onChunk(piece);
      }
    }
    const rest = decoder.decode();
    if (rest) {
      text += rest;
      handlers.onChunk(rest);
    }
  } catch {
    interrupted = true; // network drop, server-side stream error, or abort
  }
  if (handlers.signal?.aborted) interrupted = true;
  return { sessionId, engine, text, interrupted };
}

export const listSessions = (q: { recipeId?: string; scope?: 'general'; limit?: number; expand?: 'latest' } = {}) =>
  apiFetch<{ sessions: SessionSummary[]; latest?: SessionDTO | null }>('/assistant/sessions', { query: q });

export const getSession = (id: string) => apiFetch<{ session: SessionDTO }>(`/assistant/sessions/${id}`);

export const deleteSession = (id: string) => apiFetch<{ deleted: boolean }>(`/assistant/sessions/${id}`, { method: 'DELETE' });

/** Whisper fallback: upload a recording, get text back. */
export async function transcribe(blob: Blob, language: 'en' | 'hi' = 'en'): Promise<string> {
  const form = new FormData();
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  form.append('audio', blob, `voice.${ext}`);
  form.append('language', language);
  const data = await apiFetch<{ text: string }>('/assistant/transcribe', { method: 'POST', formData: form });
  return data.text;
}

/** Tell the recommendations feature the user cooked this recipe (fire-and-forget over HTTP; no feature imports). */
export function logCookInteraction(recipeId: string): void {
  apiFetch('/recommendations/interactions', { method: 'POST', body: { events: [{ recipeId, type: 'cook', source: 'cook_mode' }] } }).catch(() => undefined);
}
