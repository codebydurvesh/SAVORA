/**
 * The cart mutations as PURE functions (`prev cart -> next cart`), kept out of React so the exact semantics the pages rely
 * on - and the events they imply (see `diffCarts`) - are unit tested. Each returns `prev` itself when nothing changes.
 * `CartContext` applies them to its latest-cart ref and sets the result as plain state (never inside a `setState` updater).
 */

interface Line {
  _id: string;
  quantity: number;
}

/** `qty` more units of the ingredient: a new line, or the existing line grows. */
export function addLine<T extends Line>(prev: T[], ingredient: Omit<T, 'quantity'> & { _id: string }, qty = 1): T[] {
  if (prev.some((i) => i._id === ingredient._id)) {
    return prev.map((i) => (i._id === ingredient._id ? { ...i, quantity: i.quantity + qty } : i));
  }
  return [...prev, { ...ingredient, quantity: qty } as T];
}

/** Drops the whole line (no-op for an unknown id). */
export function removeLine<T extends Line>(prev: T[], id: string): T[] {
  return prev.some((i) => i._id === id) ? prev.filter((i) => i._id !== id) : prev;
}

/** Sets the quantity of an EXISTING line; `qty <= 0` removes it; an unknown id changes nothing (it never adds). */
export function setLineQuantity<T extends Line>(prev: T[], id: string, qty: number): T[] {
  if (!prev.some((i) => i._id === id)) return prev;
  return qty <= 0 ? prev.filter((i) => i._id !== id) : prev.map((i) => (i._id === id ? { ...i, quantity: qty } : i));
}

export function incrementLine<T extends Line>(prev: T[], id: string): T[] {
  return prev.some((i) => i._id === id) ? prev.map((i) => (i._id === id ? { ...i, quantity: i.quantity + 1 } : i)) : prev;
}

/** One unit less; the last unit removes the line. */
export function decrementLine<T extends Line>(prev: T[], id: string): T[] {
  const item = prev.find((i) => i._id === id);
  if (!item) return prev;
  if (item.quantity <= 1) return prev.filter((i) => i._id !== id);
  return prev.map((i) => (i._id === id ? { ...i, quantity: i.quantity - 1 } : i));
}

export function clearLines<T extends Line>(prev: T[]): T[] {
  return prev.length > 0 ? [] : prev;
}
