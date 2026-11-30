/**
 * aiText + aiStream. Streaming contract (from the cooking-assistant planner):
 *  - rejects with AiUnavailableError BEFORE returning a stream if AI is not configured / no model can start;
 *  - model fallback happens before any byte is emitted;
 *  - only `delta.content` is emitted - never `reasoning`, never <think> blocks (even split across chunks);
 *  - a mid-stream upstream failure makes the stream ERROR (not silently close).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiInputError, AiUnavailableError, aiStream, aiText } from '@/lib/ai';
import * as store from '@/lib/ai/store';
import { ThinkFilter } from '@/lib/ai/core';
import { blockFetch, chat, delta, failure, fastTuning, finishChunk, hang, installFetch, readAll, reasoningDelta, sse } from './helpers';

vi.mock('@/lib/ai/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/store')>();
  return { ...actual, cacheGet: vi.fn(async () => null), cacheSet: vi.fn(async () => undefined), logUsage: vi.fn(async () => undefined) };
});

const msgs = [{ role: 'user' as const, content: 'How do I fold a samosa?' }];
const base = { feature: 'assistant', system: 'You are a helpful cook.', messages: msgs };
let restoreTuning: () => void;
const savedEnv = { ...process.env };

beforeEach(() => {
  process.env.GROQ_API_KEY = 'test-key';
  delete process.env.GROQ_MODEL_SMART;
  delete process.env.GROQ_MODEL_FAST;
  blockFetch();
  restoreTuning = fastTuning();
  vi.mocked(store.logUsage).mockClear();
});
afterEach(() => {
  restoreTuning();
  vi.unstubAllGlobals();
  process.env = { ...savedEnv };
});

describe('aiText', () => {
  it('returns text from the fast tier, with low reasoning effort, and strips <think> blocks', async () => {
    const { calls } = installFetch(() => chat('<think>hmm, samosas...</think>\n\nFold the triangle twice.'));
    const r = await aiText(base);
    expect(r).toEqual({ text: 'Fold the triangle twice.', model: 'openai/gpt-oss-20b' });
    expect(calls[0].body).toMatchObject({ model: 'openai/gpt-oss-20b', reasoning_effort: 'low', stream: false });
    expect(calls[0].body).not.toHaveProperty('response_format');
    const messages = calls[0].body?.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(JSON.stringify(r)).not.toContain('SECRET-REASONING');
  });

  it('smart tier starts with the smart model; falls back on failure', async () => {
    const replies = [failure(429, 'limit', { 'retry-after': '99' }), chat('ok')];
    const { calls } = installFetch(() => replies.shift() as Response);
    const r = await aiText({ ...base, tier: 'smart' });
    expect(r.model).toBe('qwen/qwen3.8-27b');
    expect(calls.map((c) => c.body?.model)).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
  });

  it('throws AiUnavailableError when unconfigured or when all models fail; empty replies count as failures', async () => {
    process.env.GROQ_API_KEY = '';
    await expect(aiText(base)).rejects.toBeInstanceOf(AiUnavailableError);
    process.env.GROQ_API_KEY = 'test-key';
    installFetch(() => chat('   '));
    await expect(aiText(base)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it('validates and bounds the conversation', async () => {
    const { calls } = installFetch(() => chat('fine'));
    const many = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: `m${i}` }));
    await aiText({ ...base, messages: [...many, { role: 'user', content: 'x'.repeat(20_000) }] });
    const sent = calls[0].body?.messages as { content: string }[];
    expect(sent).toHaveLength(21); // system + last 20
    expect(sent.at(-1)?.content.length).toBe(6000);
    await expect(aiText({ ...base, messages: [] })).rejects.toBeInstanceOf(AiInputError);
  });

  it('times out hung requests and fails over', async () => {
    restoreTuning();
    restoreTuning = fastTuning({ timeoutMs: 100, maxRetries: 0 });
    let n = 0;
    const { calls } = installFetch((_u, init) => (n++ === 0 ? hang(init) : chat('recovered')));
    const r = await aiText(base);
    expect(r.text).toBe('recovered');
    expect(calls).toHaveLength(2);
  });
});

describe('aiStream - happy path', () => {
  it('turns Groq SSE into plain UTF-8 text chunks', async () => {
    const { calls } = installFetch(() => sse([delta('Fold '), delta('the '), delta('triangle ✓'), finishChunk(), '[DONE]']));
    const stream = await aiStream(base);
    const reader = stream.getReader();
    const first = await reader.read();
    expect(first.value).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(first.value)).toBe('Fold ');
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    expect(rest).toBe('the triangle ✓');
    expect(calls[0].body).toMatchObject({ model: 'openai/gpt-oss-20b', stream: true, reasoning_effort: 'low' });
    expect((calls[0].init.headers as Record<string, string>).Accept).toBe('text/event-stream');
  });

  it('works as the body of a Response', async () => {
    installFetch(() => sse([delta('Hello'), delta(', cook'), finishChunk(), '[DONE]']));
    const res = new Response(await aiStream(base));
    expect(await res.text()).toBe('Hello, cook');
  });

  it('handles SSE events split across arbitrary network chunks (and multi-byte characters)', async () => {
    installFetch(() => sse([delta('नमस्ते '), delta('दोस्त'), finishChunk(), '[DONE]'], { split: 7 }));
    expect(await readAll(await aiStream(base))).toBe('नमस्ते दोस्त');
  });

  it('never emits the reasoning field and strips <think> blocks, even when tags are split', async () => {
    installFetch(() =>
      sse([
        reasoningDelta('The user wants a samosa tip. SECRET-REASONING'),
        delta('<thi'),
        delta('nk>internal monologue'),
        delta(' continues</th'),
        delta('ink>\n\nFold '),
        delta('twice.'),
        delta('', { reasoning: 'more SECRET-REASONING' }),
        finishChunk(),
        '[DONE]',
      ])
    );
    const text = await readAll(await aiStream(base));
    expect(text).toBe('Fold twice.');
    expect(text).not.toMatch(/SECRET|think|monologue/);
  });

  it('logs usage once at the end (tokens from x_groq.usage)', async () => {
    installFetch(() => sse([delta('Hi'), finishChunk(), '[DONE]']));
    await readAll(await aiStream({ ...base, userId: 'u1' }));
    const ok = vi.mocked(store.logUsage).mock.calls.map((c) => c[0]).filter((e) => e.ok);
    expect(ok).toHaveLength(1);
    expect(ok[0]).toMatchObject({ feature: 'assistant', model: 'openai/gpt-oss-20b', promptTokens: 12, completionTokens: 7, userId: 'u1' });
  });
});

describe('aiStream - failures happen BEFORE the stream is returned', () => {
  it('rejects with AiUnavailableError when AI is not configured', async () => {
    process.env.GROQ_API_KEY = '';
    const { calls } = installFetch(() => sse([delta('x'), '[DONE]']));
    await expect(aiStream(base)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(0);
  });

  it('falls back to the next model when the first cannot start (429 / 500 / timeout)', async () => {
    const replies = [failure(429, 'limit', { 'retry-after': '120' })];
    const { calls } = installFetch(() => (replies.length ? (replies.shift() as Response) : sse([delta('from smart'), finishChunk(), '[DONE]'])));
    const stream = await aiStream(base); // fast chain: gpt-oss-20b -> gpt-oss-120b
    expect(await readAll(stream)).toBe('from smart');
    expect(calls.map((c) => c.body?.model)).toEqual(['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
  });

  it('falls back when the first model answers 200 but fails before producing any text', async () => {
    const replies = [sse([JSON.stringify({ error: { message: 'model overloaded' } })]), sse([delta('ok'), finishChunk(), '[DONE]'])];
    const { calls } = installFetch(() => replies.shift() as Response);
    expect(await readAll(await aiStream(base))).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('falls back when a stream is empty (no text before [DONE])', async () => {
    const replies = [sse([finishChunk(), '[DONE]']), sse([delta('second'), finishChunk(), '[DONE]'])];
    installFetch(() => replies.shift() as Response);
    expect(await readAll(await aiStream(base))).toBe('second');
  });

  it('rejects with AiUnavailableError when no model can start', async () => {
    installFetch(() => failure(503, 'down'));
    await expect(aiStream(base)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it('rejects on 401 immediately with reason "auth"', async () => {
    const { calls } = installFetch(() => failure(401, 'bad key'));
    await expect(aiStream(base)).rejects.toMatchObject({ reason: 'auth' });
    expect(calls).toHaveLength(1);
  });

  it('times out when the connection never answers', async () => {
    restoreTuning();
    restoreTuning = fastTuning({ timeoutMs: 100, maxRetries: 0 });
    installFetch((_u, init) => hang(init));
    await expect(aiStream(base)).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

describe('aiStream - mid-stream failures surface as stream errors', () => {
  it('errors the stream when the upstream connection drops after some text', async () => {
    installFetch(() => sse([delta('Fold the '), delta('triangle')], { failAfter: true }));
    const stream = await aiStream(base);
    const reader = stream.getReader();
    const chunks: string[] = [];
    await expect(
      (async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          chunks.push(new TextDecoder().decode(value));
        }
      })()
    ).rejects.toBeTruthy();
    expect(chunks.join('')).toContain('Fold the');
    const failed = vi.mocked(store.logUsage).mock.calls.map((c) => c[0]).filter((e) => !e.ok);
    expect(failed.length).toBeGreaterThanOrEqual(1);
  });

  it('errors the stream on an in-band error event', async () => {
    installFetch(() => sse([delta('partial '), JSON.stringify({ error: { message: 'upstream exploded' } })]));
    await expect(readAll(await aiStream(base))).rejects.toThrow(/upstream exploded/);
  });

  it('errors (not silently closes) when the stream ends without a finish marker', async () => {
    installFetch(() => sse([delta('cut off mid-')]));
    await expect(readAll(await aiStream(base))).rejects.toThrow(/ended unexpectedly/);
  });

  it('errors when the upstream goes idle past the timeout', async () => {
    restoreTuning();
    restoreTuning = fastTuning({ timeoutMs: 100 });
    installFetch(() => {
      let sent = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(new TextEncoder().encode(`data: ${delta('hello')}\n\n`));
            return;
          }
          return new Promise(() => undefined); // never produces more data
        },
      });
      return new Response(stream, { status: 200 });
    });
    const stream = await aiStream(base);
    await expect(readAll(stream)).rejects.toThrow(/stalled/);
  });

  it('cancelling the stream aborts the upstream request', async () => {
    const { calls } = installFetch(() => sse([delta('a'), delta('b'), delta('c'), finishChunk(), '[DONE]']));
    const stream = await aiStream(base);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(calls[0].init.signal?.aborted).toBe(true);
  });
});

describe('ThinkFilter', () => {
  it('removes think blocks across chunk boundaries and trims whitespace after them', () => {
    const f = new ThinkFilter();
    const out = ['<th', 'ink>a', 'b</thi', 'nk>', '\n\nHello ', 'wor', 'ld<', 'b>'].map((c) => f.push(c)).join('') + f.flush();
    expect(out).toBe('Hello world<b>');
  });

  it('passes ordinary text (including a lone "<") straight through', () => {
    const f = new ThinkFilter();
    expect(f.push('2 < 3 and ') + f.push('4 > 1') + f.flush()).toBe('2 < 3 and 4 > 1');
  });

  it('drops an unterminated think block', () => {
    const f = new ThinkFilter();
    expect(f.push('before <think>never ends') + f.flush()).toBe('before ');
  });
});
