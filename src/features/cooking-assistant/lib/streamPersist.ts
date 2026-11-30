/**
 * Wraps the AI text stream so the assistant turn is saved even if the client disconnects, and so a leaked system-prompt marker
 * (canary) stops the stream.
 *
 *  - normal end            -> onFinish(text, 'complete'), then the stream closes
 *  - client cancel / abort -> onFinish(partialText, 'interrupted')
 *  - upstream error        -> onFinish(partialText, 'interrupted'), then the stream errors (the client keeps its partial text and shows "interrupted")
 *  - canary seen           -> the chunk that completes it is NOT sent; a notice is sent instead, upstream is cancelled, onLeak() fires
 *
 * Canary detection is O(chunk) using a rolling tail of the previous text.
 */
export interface PersistOptions {
  canary?: string;
  onFinish: (text: string, status: 'complete' | 'interrupted') => Promise<void> | void;
  onLeak?: () => void;
}

export const LEAK_NOTICE = '\n\n[Response stopped by the safety filter.]';

export function persistingStream(upstream: ReadableStream<Uint8Array>, opts: PersistOptions): ReadableStream<Uint8Array> {
  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let text = '';
  let finished = false;

  const finish = async (status: 'complete' | 'interrupted') => {
    if (finished) return;
    finished = true;
    try {
      await opts.onFinish(text, status);
    } catch (e) {
      console.error('[assistant] failed to persist the reply:', e);
    }
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          const tail = decoder.decode();
          if (tail) {
            text += tail;
            controller.enqueue(encoder.encode(tail));
          }
          await finish('complete');
          controller.close();
          return;
        }
        const chunk = decoder.decode(value, { stream: true });
        if (!chunk) return;
        if (opts.canary) {
          const window = text.slice(-(opts.canary.length - 1)) + chunk;
          if (window.includes(opts.canary)) {
            opts.onLeak?.();
            text += LEAK_NOTICE;
            controller.enqueue(encoder.encode(LEAK_NOTICE));
            await finish('interrupted');
            reader.cancel().catch(() => undefined);
            controller.close();
            return;
          }
        }
        text += chunk;
        controller.enqueue(encoder.encode(chunk));
      } catch (e) {
        await finish('interrupted');
        controller.error(e);
      }
    },
    async cancel(reason) {
      await finish('interrupted');
      try {
        await reader.cancel(reason);
      } catch {
        /* upstream already closed */
      }
    },
  });
}

/** A one-shot text stream (used for the rules fallback so the client has one code path). Emits in small pieces. */
export function textToStream(text: string, pieceSize = 48): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let pos = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pos >= text.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(text.slice(pos, pos + pieceSize)));
      pos += pieceSize;
    },
  });
}
