import type { CartTrackBody, CartTrackEvent } from '@/features/admin/types';

/**
 * Pure cart-tracking helpers (no React, no DOM, no network) so they can be unit tested.
 * The limits mirror the server schema in `src/features/admin/server/cart-track.ts`: one bad value would make the
 * server answer 400 to EVERY flush (each one resends the whole cart), so everything is normalised here first.
 */

export const MAX_EVENTS_PER_REQUEST = 50;
export const MAX_CART_LINES = 100;
export const MAX_LINE_QUANTITY = 999;

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;

/** What the tracker needs to know about one cart line. */
export interface CartLine {
  ingredientId: string;
  quantity: number;
}

/**
 * Cart items (the storefront `CartItem` shape: `_id` + `quantity`) -> clean lines: valid ObjectId, whole quantity in
 * 1..999, duplicates merged, at most 100 lines. Anything unusable is dropped silently.
 */
export function toCartLines(items: ReadonlyArray<{ _id?: unknown; quantity?: unknown }>): CartLine[] {
  const byId = new Map<string, number>();
  for (const item of items) {
    const id = typeof item?._id === 'string' ? item._id : '';
    const qty = Math.floor(Number(item?.quantity));
    if (!OBJECT_ID.test(id) || !Number.isFinite(qty) || qty < 1) continue;
    byId.set(id, Math.min(MAX_LINE_QUANTITY, (byId.get(id) ?? 0) + qty));
  }
  return [...byId].slice(0, MAX_CART_LINES).map(([ingredientId, quantity]) => ({ ingredientId, quantity }));
}

/** Appends `quantity` units as one or more events (a single event holds at most 999 units). */
function pushChunked(out: CartTrackEvent[], ingredientId: string, action: CartTrackEvent['action'], quantity: number): void {
  let left = Math.floor(quantity);
  while (left > 0) {
    const chunk = Math.min(left, MAX_LINE_QUANTITY);
    out.push({ ingredientId, action, quantity: chunk });
    left -= chunk;
  }
}

/**
 * The events that turn cart `prev` into cart `next`: a higher quantity is an `add` of the difference, a lower one (or a
 * line that disappeared) is a `remove` of the difference. Unchanged lines produce nothing - in particular loading the
 * stored cart on page load (`[]` -> stored) must NOT be diffed (the provider simply never calls this for hydration).
 */
export function diffCarts(prev: readonly CartLine[], next: readonly CartLine[]): CartTrackEvent[] {
  const before = new Map(prev.map((l) => [l.ingredientId, l.quantity]));
  const after = new Map(next.map((l) => [l.ingredientId, l.quantity]));
  const events: CartTrackEvent[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(id) ?? 0) - (before.get(id) ?? 0);
    if (delta > 0) pushChunked(events, id, 'add', delta);
    else if (delta < 0) pushChunked(events, id, 'remove', -delta);
  }
  return events;
}

/** `purchase` for every line of the cart that was just ordered. */
export function purchaseEvents(lines: readonly CartLine[]): CartTrackEvent[] {
  const events: CartTrackEvent[] = [];
  for (const line of lines) pushChunked(events, line.ingredientId, 'purchase', line.quantity);
  return events;
}

/** Merges events of the same ingredient + action (quantities summed, first-seen order kept). */
export function coalesceEvents(events: readonly CartTrackEvent[]): CartTrackEvent[] {
  const totals = new Map<string, CartTrackEvent>();
  for (const e of events) {
    const key = `${e.action}:${e.ingredientId}`;
    const existing = totals.get(key);
    if (existing) existing.quantity += e.quantity;
    else totals.set(key, { ...e });
  }
  const out: CartTrackEvent[] = [];
  for (const e of totals.values()) pushChunked(out, e.ingredientId, e.action, e.quantity);
  return out;
}

/** Splits `events` into request-sized batches (50 max each). */
export function splitBatches(events: readonly CartTrackEvent[], size = MAX_EVENTS_PER_REQUEST): CartTrackEvent[][] {
  const batches: CartTrackEvent[][] = [];
  for (let i = 0; i < events.length; i += size) batches.push(events.slice(i, i + size));
  return batches;
}

/** The request body for one batch + the current cart (never sends a price: the server reads it from the catalogue). */
export function buildTrackBody(events: readonly CartTrackEvent[], cart: readonly CartLine[]): CartTrackBody {
  return {
    events: events.slice(0, MAX_EVENTS_PER_REQUEST).map((e) => ({ ingredientId: e.ingredientId, action: e.action, quantity: e.quantity })),
    cart: cart.slice(0, MAX_CART_LINES).map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity })),
  };
}
