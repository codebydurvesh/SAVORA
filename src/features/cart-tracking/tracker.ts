import type { CartTrackBody, CartTrackEvent } from '@/features/admin/types';
import { MAX_EVENTS_PER_REQUEST, buildTrackBody, coalesceEvents, splitBatches, type CartLine } from './delta';

/**
 * Client-side batcher for `POST /api/cart/track`. Framework free: the network, the clock and the "is anybody signed in"
 * check are injected, so the queueing rules are unit tested without React or a browser.
 *
 *  - events are coalesced (same ingredient + action) and sent ~1 s after the last one (never later than `maxWaitMs`
 *    after the first), together with the WHOLE current cart (the server replaces the stored snapshot with it)
 *  - one request in flight at a time, so an older cart can never overwrite a newer one on the server
 *  - transient failures (network, 429, 5xx) are retried a couple of times, everything else is dropped
 *  - nothing ever throws into the caller: tracking must not be able to break the cart
 */

export interface CartTrackerOptions {
  /** normal request (the app's `apiFetch`); reject on failure, an error with a numeric `status` is classified */
  send: (body: CartTrackBody) => Promise<void>;
  /** fire-and-forget request for `pagehide` / `visibilitychange` (a `fetch` with `keepalive`) */
  sendKeepalive: (body: CartTrackBody) => void;
  /** the cart as it is RIGHT NOW (read at send time, not at enqueue time) */
  getCart: () => CartLine[];
  /** guests are not tracked; also re-checked at flush time (a logout empties the queue) */
  hasSession: () => boolean;
  debounceMs?: number;
  maxWaitMs?: number;
  retryDelayMs?: number;
  maxFailures?: number;
}

export interface CartTracker {
  /** queue events (no-op without a session) and schedule a flush */
  track(events: readonly CartTrackEvent[]): void;
  /** schedule a send of the cart alone (page load with a stored cart, login) */
  syncSnapshot(): void;
  /** send everything queued now; resolves when the queue is empty (or a retry was scheduled) */
  flush(): Promise<void>;
  /** page is going away: send what is queued with keepalive requests, synchronously */
  flushOnHide(): void;
  /** forget everything queued (the signed-in user changed) */
  reset(): void;
  /** clear the pending timer */
  dispose(): void;
  /** number of queued events (tests / diagnostics) */
  pendingCount(): number;
}

/** Never hold more than this many events in memory (a long offline stretch must not grow without bound). */
const MAX_PENDING = 200;

function isRetryable(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== 'number') return true; // network error / aborted
  return status === 429 || status >= 500;
}

export function createCartTracker(opts: CartTrackerOptions): CartTracker {
  const debounceMs = opts.debounceMs ?? 1000;
  const maxWaitMs = opts.maxWaitMs ?? 5000;
  const retryDelayMs = opts.retryDelayMs ?? 5000;
  const maxFailures = opts.maxFailures ?? 3;

  let pending: CartTrackEvent[] = [];
  let snapshotDirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstQueuedAt = 0;
  /** true from the start of a drain loop until it has decided to exit (toggled synchronously, so no flush can slip between) */
  let running = false;
  let inflight: Promise<void> = Promise.resolve();
  let rerun = false;
  let failures = 0;
  /** bumped by reset(): the result of a request started for the previous user is ignored */
  let epoch = 0;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const schedule = (delay?: number) => {
    clearTimer();
    const now = Date.now();
    if (!firstQueuedAt) firstQueuedAt = now;
    const wait = delay ?? Math.max(0, Math.min(debounceMs, firstQueuedAt + maxWaitMs - now));
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, wait);
  };

  const drop = () => {
    pending = [];
    snapshotDirty = false;
  };

  async function drain(): Promise<void> {
    try {
      do {
        rerun = false;
        while (pending.length > 0 || snapshotDirty) {
          if (!opts.hasSession()) {
            drop();
            return;
          }
          const myEpoch = epoch;
          const batch = pending.slice(0, MAX_EVENTS_PER_REQUEST);
          pending = pending.slice(batch.length);
          const wasDirty = snapshotDirty;
          snapshotDirty = false;
          try {
            await opts.send(buildTrackBody(batch, opts.getCart()));
            failures = 0;
          } catch (err) {
            if (myEpoch !== epoch) continue; // the user changed meanwhile: that batch is not ours any more
            failures += 1;
            if (isRetryable(err) && failures < maxFailures) {
              pending = [...batch, ...pending].slice(0, MAX_PENDING);
              snapshotDirty = snapshotDirty || wasDirty;
              schedule(retryDelayMs * failures);
              return;
            }
            failures = 0; // a rejected batch (400 / 401 / 403 / out of retries) is dropped; the next flush resends the cart
          }
        }
      } while (rerun);
    } finally {
      running = false;
    }
  }

  function flush(): Promise<void> {
    clearTimer();
    firstQueuedAt = 0;
    if (running) {
      rerun = true; // the running drain loop picks up whatever was queued meanwhile
      return inflight;
    }
    running = true;
    inflight = drain().catch(() => undefined);
    return inflight;
  }

  return {
    track(events) {
      try {
        if (events.length === 0 || !opts.hasSession()) return;
        pending = coalesceEvents([...pending, ...events]);
        if (pending.length > MAX_PENDING) pending = pending.slice(pending.length - MAX_PENDING);
        snapshotDirty = true;
        schedule();
      } catch {
        /* tracking must never break the cart */
      }
    },

    syncSnapshot() {
      try {
        if (!opts.hasSession()) return;
        snapshotDirty = true;
        schedule();
      } catch {
        /* ignore */
      }
    },

    flush,

    flushOnHide() {
      try {
        clearTimer();
        firstQueuedAt = 0;
        if (!opts.hasSession()) {
          drop();
          return;
        }
        if (pending.length === 0 && !snapshotDirty) return;
        const cart = opts.getCart();
        const batches = splitBatches(pending);
        drop();
        for (const batch of batches.length ? batches : [[]]) opts.sendKeepalive(buildTrackBody(batch, cart));
      } catch {
        /* the page is closing anyway */
      }
    },

    reset() {
      epoch += 1;
      failures = 0;
      clearTimer();
      firstQueuedAt = 0;
      drop();
    },

    dispose: clearTimer,

    pendingCount: () => pending.length,
  };
}
