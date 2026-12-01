import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartTrackBody } from '@/features/admin/types';
import {
  addLine,
  buildTrackBody,
  clearLines,
  coalesceEvents,
  createCartTracker,
  decrementLine,
  diffCarts,
  incrementLine,
  purchaseEvents,
  removeLine,
  setLineQuantity,
  splitBatches,
  toCartLines,
  type CartLine,
} from '@/features/cart-tracking';

const id = (n: number) => n.toString(16).padStart(24, '0');
const A = id(1);
const B = id(2);
const C = id(3);

type Item = { _id: string; name: string; quantity: number };
const item = (n: number, quantity: number): Item => ({ _id: id(n), name: `Item ${n}`, quantity });

describe('toCartLines', () => {
  it('keeps valid lines, floors quantities, merges duplicates and caps at 999 / 100 lines', () => {
    expect(toCartLines([{ _id: A, quantity: 2.9 }, { _id: B, quantity: 1 }, { _id: A, quantity: 3 }])).toEqual([
      { ingredientId: A, quantity: 5 },
      { ingredientId: B, quantity: 1 },
    ]);
    expect(toCartLines([{ _id: A, quantity: 5000 }])).toEqual([{ ingredientId: A, quantity: 999 }]);
    const many = Array.from({ length: 130 }, (_, i) => ({ _id: id(i + 1), quantity: 1 }));
    expect(toCartLines(many)).toHaveLength(100);
  });

  it('drops anything the server would reject (bad ids, zero / negative / NaN quantities)', () => {
    expect(
      toCartLines([
        { _id: 'not-an-id', quantity: 1 },
        { _id: A, quantity: 0 },
        { _id: B, quantity: -2 },
        { _id: C, quantity: Number.NaN },
        { _id: undefined, quantity: 1 },
        { _id: id(9), quantity: '3' },
      ])
    ).toEqual([{ ingredientId: id(9), quantity: 3 }]);
  });
});

describe('diffCarts', () => {
  const lines = (...pairs: Array<[string, number]>): CartLine[] => pairs.map(([ingredientId, quantity]) => ({ ingredientId, quantity }));

  it('a new line is an add of its quantity, a bigger quantity an add of the difference', () => {
    expect(diffCarts(lines(), lines([A, 2]))).toEqual([{ ingredientId: A, action: 'add', quantity: 2 }]);
    expect(diffCarts(lines([A, 2]), lines([A, 5]))).toEqual([{ ingredientId: A, action: 'add', quantity: 3 }]);
  });

  it('a smaller quantity or a vanished line is a remove', () => {
    expect(diffCarts(lines([A, 5]), lines([A, 2]))).toEqual([{ ingredientId: A, action: 'remove', quantity: 3 }]);
    expect(diffCarts(lines([A, 2], [B, 1]), lines([B, 1]))).toEqual([{ ingredientId: A, action: 'remove', quantity: 2 }]);
  });

  it('emits nothing when the cart did not change (hydrating the stored cart is never diffed)', () => {
    expect(diffCarts(lines([A, 2], [B, 1]), lines([B, 1], [A, 2]))).toEqual([]);
    expect(diffCarts(lines(), lines())).toEqual([]);
  });

  it('handles several lines at once and splits quantities above 999 into valid events', () => {
    const events = diffCarts(lines([A, 1], [B, 4]), lines([A, 3], [C, 2]));
    expect(events).toEqual(
      expect.arrayContaining([
        { ingredientId: A, action: 'add', quantity: 2 },
        { ingredientId: B, action: 'remove', quantity: 4 },
        { ingredientId: C, action: 'add', quantity: 2 },
      ])
    );
    expect(events).toHaveLength(3);
    const big = diffCarts(lines(), [{ ingredientId: A, quantity: 2500 }]);
    expect(big.map((e) => e.quantity)).toEqual([999, 999, 502]);
  });
});

describe('cart operations (the exact semantics of CartContext) and the events they imply', () => {
  /** What CartContext.commit does: compute from the latest cart, diff, remember the new cart. */
  function makeCart(initial: Item[] = []) {
    let cart = initial;
    const events: ReturnType<typeof diffCarts> = [];
    return {
      get items() {
        return cart;
      },
      events,
      apply(compute: (prev: Item[]) => Item[]) {
        const prev = cart;
        const next = compute(prev);
        if (next === prev) return;
        cart = next;
        events.push(...diffCarts(toCartLines(prev), toCartLines(next)));
      },
    };
  }

  it('addItem: new line / existing line / several calls in the same tick', () => {
    const c = makeCart();
    c.apply((p) => addLine(p, { _id: A, name: 'A' }, 1));
    c.apply((p) => addLine(p, { _id: A, name: 'A' }, 2));
    c.apply((p) => addLine(p, { _id: B, name: 'B' }, 1));
    expect(c.items.map((i) => [i._id, i.quantity])).toEqual([[A, 3], [B, 1]]);
    expect(coalesceEvents(c.events)).toEqual([
      { ingredientId: A, action: 'add', quantity: 3 },
      { ingredientId: B, action: 'add', quantity: 1 },
    ]);
  });

  it('increment / decrement / updateQuantity up and down / removeItem', () => {
    const c = makeCart([item(1, 2), item(2, 1), item(3, 4)]);
    c.apply((p) => incrementLine(p, A)); // +1 add
    c.apply((p) => decrementLine(p, A)); // -1 remove
    c.apply((p) => decrementLine(p, B)); // last unit: line removed, remove 1
    c.apply((p) => setLineQuantity(p, C, 6)); // +2 add
    c.apply((p) => setLineQuantity(p, C, 1)); // -5 remove
    c.apply((p) => removeLine(p, A)); // remove 2
    expect(c.items.map((i) => [i._id, i.quantity])).toEqual([[C, 1]]);
    expect(c.events).toEqual([
      { ingredientId: A, action: 'add', quantity: 1 },
      { ingredientId: A, action: 'remove', quantity: 1 },
      { ingredientId: B, action: 'remove', quantity: 1 },
      { ingredientId: C, action: 'add', quantity: 2 },
      { ingredientId: C, action: 'remove', quantity: 5 },
      { ingredientId: A, action: 'remove', quantity: 2 },
    ]);
  });

  it('keeps the old no-op semantics: unknown ids change nothing, updateQuantity never adds, qty <= 0 removes', () => {
    const base = [item(1, 2)];
    expect(removeLine(base, B)).toBe(base);
    expect(setLineQuantity(base, B, 5)).toBe(base);
    expect(incrementLine(base, B)).toBe(base);
    expect(decrementLine(base, B)).toBe(base);
    expect(setLineQuantity(base, A, 0)).toEqual([]);
    expect(setLineQuantity(base, A, -3)).toEqual([]);
    expect(clearLines([])).toEqual([]);
    const c = makeCart(base);
    c.apply((p) => setLineQuantity(p, B, 5));
    expect(c.events).toEqual([]);
  });

  it('clearCart records a remove for every line (it is not a purchase)', () => {
    const c = makeCart([item(1, 2), item(2, 3)]);
    c.apply((p) => clearLines(p));
    expect(c.items).toEqual([]);
    expect(c.events.map((e) => e.action)).toEqual(['remove', 'remove']);
    expect(c.events.reduce((s, e) => s + e.quantity, 0)).toBe(5);
  });

  it('computing the same change twice (a StrictMode double invocation) never double counts: events come from one diff', () => {
    const prev = [item(1, 1)];
    const compute = (p: Item[]) => addLine(p, { _id: A, name: 'A' }, 2);
    const first = compute(prev);
    const second = compute(prev); // React would call an updater twice; the provider calls compute once and diffs once
    expect(first).toEqual(second);
    expect(diffCarts(toCartLines(prev), toCartLines(first))).toEqual([{ ingredientId: A, action: 'add', quantity: 2 }]);
  });

  it('hydrating the stored cart produces no events (only a snapshot sync is allowed)', () => {
    const stored = [item(1, 2), item(2, 5)];
    // the provider assigns the stored cart straight to its ref; the only thing ever diffed is prev -> next of a user action
    expect(diffCarts(toCartLines(stored), toCartLines(stored))).toEqual([]);
  });

  it('checkout: a purchase for every line and NO remove events', () => {
    const lines = toCartLines([item(1, 2), item(2, 1)]);
    const events = purchaseEvents([...lines.slice(0, 1), { ingredientId: B, quantity: 1500 }]); // > 999 is split into valid events
    expect(events.every((e) => e.action === 'purchase')).toBe(true);
    expect(events.filter((e) => e.ingredientId === A)).toEqual([{ ingredientId: A, action: 'purchase', quantity: 2 }]);
    expect(events.filter((e) => e.ingredientId === B).map((e) => e.quantity)).toEqual([999, 501]);
  });
});

describe('coalesceEvents / splitBatches / buildTrackBody', () => {
  it('merges the same ingredient + action, keeps different actions apart and first-seen order', () => {
    const merged = coalesceEvents([
      { ingredientId: A, action: 'add', quantity: 1 },
      { ingredientId: B, action: 'add', quantity: 2 },
      { ingredientId: A, action: 'remove', quantity: 1 },
      { ingredientId: A, action: 'add', quantity: 4 },
    ]);
    expect(merged).toEqual([
      { ingredientId: A, action: 'add', quantity: 5 },
      { ingredientId: B, action: 'add', quantity: 2 },
      { ingredientId: A, action: 'remove', quantity: 1 },
    ]);
    expect(coalesceEvents([{ ingredientId: A, action: 'add', quantity: 999 }, { ingredientId: A, action: 'add', quantity: 2 }]).map((e) => e.quantity)).toEqual([999, 2]);
  });

  it('does not mutate its input', () => {
    const input = [{ ingredientId: A, action: 'add' as const, quantity: 1 }, { ingredientId: A, action: 'add' as const, quantity: 1 }];
    coalesceEvents(input);
    expect(input.map((e) => e.quantity)).toEqual([1, 1]);
  });

  it('splits into batches of at most 50', () => {
    const events = Array.from({ length: 120 }, (_, i) => ({ ingredientId: id(i + 1), action: 'add' as const, quantity: 1 }));
    expect(splitBatches(events).map((b) => b.length)).toEqual([50, 50, 20]);
    expect(splitBatches([])).toEqual([]);
  });

  it('the body carries ids / actions / quantities only - never a price', () => {
    const dirty = { ingredientId: A, action: 'add' as const, quantity: 1, price: 1, unitPrice: 1 };
    const body = buildTrackBody([dirty], [{ ingredientId: A, quantity: 1, price: 1 } as CartLine]);
    expect(body).toEqual({ events: [{ ingredientId: A, action: 'add', quantity: 1 }], cart: [{ ingredientId: A, quantity: 1 }] });
  });
});

describe('createCartTracker', () => {
  let cart: CartLine[];
  let session: boolean;
  let sent: CartTrackBody[];
  let hidden: CartTrackBody[];
  let sendImpl: (body: CartTrackBody) => Promise<void>;

  const make = (extra: Partial<Parameters<typeof createCartTracker>[0]> = {}) =>
    createCartTracker({
      send: (body) => {
        sent.push(body);
        return sendImpl(body);
      },
      sendKeepalive: (body) => void hidden.push(body),
      getCart: () => cart,
      hasSession: () => session,
      ...extra,
    });

  beforeEach(() => {
    vi.useFakeTimers();
    cart = [{ ingredientId: A, quantity: 2 }];
    session = true;
    sent = [];
    hidden = [];
    sendImpl = async () => undefined;
  });
  afterEach(() => vi.useRealTimers());

  it('does nothing for guests (no session)', async () => {
    session = false;
    const t = make();
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    t.syncSnapshot();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([]);
    expect(t.pendingCount()).toBe(0);
  });

  it('debounces ~1 s, coalesces events and sends the whole current cart (read at send time)', async () => {
    const t = make();
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(600);
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }, { ingredientId: B, action: 'remove', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(900);
    expect(sent).toHaveLength(0); // the second event restarted the debounce
    cart = [{ ingredientId: A, quantity: 9 }]; // changes before the flush: the LATEST cart is sent
    await vi.advanceTimersByTimeAsync(200);
    expect(sent).toEqual([
      {
        events: [
          { ingredientId: A, action: 'add', quantity: 2 },
          { ingredientId: B, action: 'remove', quantity: 1 },
        ],
        cart: [{ ingredientId: A, quantity: 9 }],
      },
    ]);
    expect(t.pendingCount()).toBe(0);
  });

  it('never waits longer than maxWait while the user keeps clicking', async () => {
    const t = make({ debounceMs: 1000, maxWaitMs: 3000 });
    for (let i = 0; i < 6; i++) {
      t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
      await vi.advanceTimersByTimeAsync(700);
    }
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(sent[0].events[0].quantity).toBeGreaterThanOrEqual(3);
  });

  it('a snapshot sync sends the cart with no events', async () => {
    const t = make();
    t.syncSnapshot();
    t.syncSnapshot(); // StrictMode runs the hydrate effect twice: still one request
    await vi.advanceTimersByTimeAsync(1100);
    expect(sent).toEqual([{ events: [], cart: [{ ingredientId: A, quantity: 2 }] }]);
  });

  it('splits more than 50 events into sequential requests (one in flight at a time)', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    sendImpl = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 50));
      inFlight -= 1;
    };
    const t = make();
    t.track(Array.from({ length: 120 }, (_, i) => ({ ingredientId: id(i + 1), action: 'add' as const, quantity: 1 })));
    await vi.advanceTimersByTimeAsync(1100);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent.map((b) => b.events.length)).toEqual([50, 50, 20]);
    expect(maxInFlight).toBe(1);
  });

  it('events queued while a request is in flight go out afterwards, in order, never concurrently', async () => {
    let release: () => void = () => undefined;
    let calls = 0;
    sendImpl = () => {
      calls += 1;
      return calls === 1 ? new Promise<void>((r) => (release = r)) : Promise.resolve();
    };
    const t = make();
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(1100); // first request is now pending
    t.track([{ ingredientId: B, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(1100);
    expect(sent).toHaveLength(1); // still waiting for the first response
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.map((b) => b.events.map((e) => e.ingredientId))).toEqual([[A], [B]]);
  });

  it('checkout style: track + flush() sends immediately, with the empty cart', async () => {
    const t = make();
    cart = [];
    t.track(purchaseEvents([{ ingredientId: A, quantity: 2 }]));
    await t.flush();
    expect(sent).toEqual([{ events: [{ ingredientId: A, action: 'purchase', quantity: 2 }], cart: [] }]);
  });

  it('retries transient failures (network / 429 / 5xx) and gives up after maxFailures', async () => {
    let attempts = 0;
    sendImpl = async () => {
      attempts += 1;
      if (attempts < 3) throw Object.assign(new Error('boom'), { status: 503 });
    };
    const t = make({ retryDelayMs: 100 });
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(1100);
    await vi.advanceTimersByTimeAsync(5000);
    expect(attempts).toBe(3);
    expect(sent[2].events).toEqual([{ ingredientId: A, action: 'add', quantity: 1 }]);
    expect(t.pendingCount()).toBe(0);

    sent = [];
    sendImpl = async () => {
      throw new TypeError('network down'); // no status
    };
    const t2 = make({ retryDelayMs: 100, maxFailures: 3 });
    t2.track([{ ingredientId: B, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(3);
    expect(t2.pendingCount()).toBe(0);
  });

  it('drops a rejected batch (400 / 401 / 403) instead of retrying it forever', async () => {
    sendImpl = async () => {
      throw Object.assign(new Error('bad'), { status: 400 });
    };
    const t = make({ retryDelayMs: 100 });
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
    expect(t.pendingCount()).toBe(0);
  });

  it('swallows send errors (the cart must never break)', async () => {
    sendImpl = async () => {
      throw new Error('anything');
    };
    const t = make();
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    await expect(t.flush()).resolves.toBeUndefined();
  });

  it('flushOnHide sends keepalive requests right away and empties the queue (no second send from the debounce)', async () => {
    const t = make();
    t.track(Array.from({ length: 70 }, (_, i) => ({ ingredientId: id(i + 1), action: 'add' as const, quantity: 1 })));
    t.flushOnHide();
    expect(hidden.map((b) => b.events.length)).toEqual([50, 20]);
    expect(hidden[0].cart).toEqual([{ ingredientId: A, quantity: 2 }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toEqual([]);
    t.flushOnHide(); // nothing left
    expect(hidden).toHaveLength(2);
  });

  it('flushOnHide with only a pending snapshot sync sends the cart alone; without a session it sends nothing', () => {
    const t = make();
    t.syncSnapshot();
    t.flushOnHide();
    expect(hidden).toEqual([{ events: [], cart: [{ ingredientId: A, quantity: 2 }] }]);

    session = false;
    const t2 = make();
    t2.track([{ ingredientId: A, action: 'add', quantity: 1 }]); // ignored: guest
    t2.flushOnHide();
    expect(hidden).toHaveLength(1);
  });

  it('a logout between enqueue and flush discards the queue; reset() forgets the previous user', async () => {
    const t = make();
    t.track([{ ingredientId: A, action: 'add', quantity: 1 }]);
    session = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([]);
    expect(t.pendingCount()).toBe(0);

    session = true;
    t.track([{ ingredientId: B, action: 'add', quantity: 1 }]);
    t.reset();
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual([]);
  });

  it('bounds its memory when the network stays down', () => {
    const t = make();
    t.track(Array.from({ length: 500 }, (_, i) => ({ ingredientId: id(i + 1), action: 'add' as const, quantity: 1 })));
    expect(t.pendingCount()).toBe(200);
  });
});
