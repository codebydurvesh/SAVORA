/**
 * Shared helpers for the AI tests. NOTHING here talks to the network: every test file installs a fetch mock via
 * `installFetch()` in beforeEach, whose default behaviour is to THROW (so a forgotten mock can never reach Groq).
 */
import { vi } from 'vitest';
import { aiTuning } from '@/lib/ai';

export type FetchHandler = (url: string, init: RequestInit & { signal?: AbortSignal }) => Response | Promise<Response>;

export interface RecordedCall {
  url: string;
  init: RequestInit & { signal?: AbortSignal };
  /** Parsed JSON body (chat requests) or undefined (multipart). */
  body?: Record<string, unknown>;
}

/** Replace global fetch with a recording mock. Returns the recorded calls and the vi.fn. */
export function installFetch(handler?: FetchHandler) {
  const calls: RecordedCall[] = [];
  const fn = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? input);
    const rec: RecordedCall = { url, init: (init ?? {}) as RecordedCall['init'] };
    if (typeof init?.body === 'string') {
      try {
        rec.body = JSON.parse(init.body);
      } catch {
        /* not JSON */
      }
    }
    calls.push(rec);
    if (!handler) throw new Error('Unexpected fetch call in test (no handler installed): ' + url);
    return handler(url, rec.init);
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

/** Default: fail loudly if a test forgets to install a handler. */
export function blockFetch() {
  return installFetch();
}

export const json = (data: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

/** A successful chat completion (with the extra `reasoning` field gpt-oss returns, which must be ignored). */
export function chat(content: string | null, extra: { finish?: string; prompt?: number; completion?: number } = {}) {
  return json({
    id: 'chatcmpl-test',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, reasoning: 'SECRET-REASONING-SHOULD-NEVER-LEAK' },
        finish_reason: extra.finish ?? 'stop',
      },
    ],
    usage: { prompt_tokens: extra.prompt ?? 21, completion_tokens: extra.completion ?? 8, total_tokens: 29 },
  });
}

export function failure(status: number, message = 'boom', headers: Record<string, string> = {}, extraError: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ error: { message, type: 'test_error', ...extraError } }), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** Build an SSE Response from raw event payload strings (each becomes `data: <payload>\n\n`). */
export function sse(events: string[], opts: { split?: number; failAfter?: boolean } = {}) {
  const text = events.map((e) => `data: ${e}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  const size = opts.split ?? bytes.length;
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        if (opts.failAfter) controller.error(new Error('socket hang up'));
        else controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export const delta = (content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ choices: [{ index: 0, delta: { content, ...extra }, finish_reason: null }] });
export const reasoningDelta = (reasoning: string) =>
  JSON.stringify({ choices: [{ index: 0, delta: { reasoning }, finish_reason: null }] });
export const finishChunk = () => JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 12, completion_tokens: 7 } } });

/** A fetch handler that never answers but rejects when the AbortSignal fires (what real fetch does). */
export function hang(init: { signal?: AbortSignal }): Promise<Response> {
  return new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
  });
}

/** Shrink waits so retry / timeout paths run in milliseconds. Restore with the returned function. */
export function fastTuning(overrides: Partial<typeof aiTuning> = {}) {
  const original = { ...aiTuning };
  Object.assign(aiTuning, { retryBaseMs: 1, maxRetryWaitMs: 5, sameModelMaxWaitMs: 50, timeoutMs: 200, sleep: async () => undefined }, overrides);
  return () => Object.assign(aiTuning, original);
}

export async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return out + decoder.decode();
    out += decoder.decode(value, { stream: true });
  }
}
