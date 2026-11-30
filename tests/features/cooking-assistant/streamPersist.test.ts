import { describe, expect, it, vi } from 'vitest';
import { LEAK_NOTICE, persistingStream, textToStream } from '@/features/cooking-assistant/lib/streamPersist';

const enc = new TextEncoder();

function source(chunks: string[], opts: { failAfter?: number; delayMs?: number } = {}): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.failAfter !== undefined && i >= opts.failAfter) return c.error(new Error('upstream boom'));
      if (i >= chunks.length) return c.close();
      c.enqueue(enc.encode(chunks[i++]));
    },
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += dec.decode(value, { stream: true });
  }
  return out;
}

describe('persistingStream', () => {
  it('passes text through and persists the complete reply', async () => {
    const onFinish = vi.fn();
    const out = await readAll(persistingStream(source(['Hel', 'lo ', 'world']), { onFinish }));
    expect(out).toBe('Hello world');
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith('Hello world', 'complete');
  });

  it('persists the partial text when the client cancels', async () => {
    const onFinish = vi.fn();
    const stream = persistingStream(source(['one ', 'two ', 'three '], { delayMs: 2 }), { onFinish });
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    expect(onFinish).toHaveBeenCalledTimes(1);
    const [text, status] = onFinish.mock.calls[0];
    expect(status).toBe('interrupted');
    expect(text.startsWith('one')).toBe(true);
  });

  it('persists the partial and errors the stream when upstream fails', async () => {
    const onFinish = vi.fn();
    const stream = persistingStream(source(['abc ', 'def '], { failAfter: 1 }), { onFinish });
    await expect(readAll(stream)).rejects.toThrow('upstream boom');
    expect(onFinish).toHaveBeenCalledWith('abc ', 'interrupted');
  });

  it('stops the stream when the canary appears, even split across chunks', async () => {
    const onFinish = vi.fn();
    const onLeak = vi.fn();
    const canary = 'SAV-deadbeef0001';
    const out = await readAll(persistingStream(source(['My marker is SAV-dead', 'beef0001 and more text', ' never sent']), { canary, onFinish, onLeak }));
    expect(out).not.toContain(canary);
    expect(out.endsWith(LEAK_NOTICE)).toBe(true);
    expect(onLeak).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith(expect.stringContaining('safety filter'), 'interrupted');
    expect(onFinish.mock.calls[0][0]).not.toContain(canary);
  });

  it('does not let a failing onFinish break the stream', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = await readAll(persistingStream(source(['ok']), { onFinish: () => Promise.reject(new Error('db down')) }));
    expect(out).toBe('ok');
    spy.mockRestore();
  });

  it('decodes multi-byte characters split across chunks', async () => {
    const bytes = enc.encode('crème brûlée');
    const half = Math.floor(bytes.length / 2);
    const s = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, half));
        c.enqueue(bytes.slice(half));
        c.close();
      },
    });
    const onFinish = vi.fn();
    expect(await readAll(persistingStream(s, { onFinish }))).toBe('crème brûlée');
    expect(onFinish).toHaveBeenCalledWith('crème brûlée', 'complete');
  });
});

describe('textToStream', () => {
  it('emits the text in pieces', async () => {
    const text = 'x'.repeat(130);
    const out = await readAll(textToStream(text, 50));
    expect(out).toBe(text);
  });
  it('handles empty text', async () => expect(await readAll(textToStream(''))).toBe(''));
});
