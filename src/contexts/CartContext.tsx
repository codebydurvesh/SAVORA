'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import AuthContext from '@/contexts/AuthContext';
import {
  addLine,
  clearLines,
  createCartTracker,
  decrementLine,
  diffCarts,
  incrementLine,
  purchaseEvents,
  removeLine,
  sendTrackBody,
  sendTrackBodyKeepalive,
  setLineQuantity,
  toCartLines,
  type CartTracker,
} from '@/features/cart-tracking';
import { GST_RATE } from '@/lib/constants';
import { hasSessionHint } from '@/lib/client/api';
import type { IngredientDTO } from '@/types/recipe';

/** A store ingredient plus the quantity in the cart. */
export type CartItem = IngredientDTO & { quantity: number };

export interface CartTotals {
  subtotal: number;
  gstRate: number;
  gstAmount: number;
  total: number;
  /** total number of units in the cart */
  itemCount: number;
}

interface CartContextValue {
  // ---- ARCHITECTURE section 8b contract ----
  items: CartItem[];
  addItem: (ingredient: IngredientDTO, qty?: number) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, qty: number) => void;
  /** Empties the cart. Tracked as `remove` events (it is NOT a purchase). */
  clearCart: () => void;
  totals: CartTotals;

  // ---- convenience / backwards compatible API used by the pages ----
  cartItems: CartItem[];
  itemCount: number;
  subtotal: number;
  gstAmount: number;
  gstRate: number;
  total: number;
  addToCart: (ingredient: IngredientDTO, qty?: number) => void;
  removeFromCart: (id: string) => void;
  incrementQuantity: (id: string) => void;
  decrementQuantity: (id: string) => void;
  getCartItem: (id: string) => CartItem | undefined;
  isInCart: (id: string) => boolean;

  // ---- admin cart analytics ----
  /** Order confirmed: records a `purchase` for every line (plus the now-empty cart), then empties the cart. */
  checkout: () => void;
}

const STORAGE_KEY = 'savora_cart';
const CartContext = createContext<CartContextValue | null>(null);

function readStorage(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as CartItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Shopping cart state, persisted in localStorage under `savora_cart` (same key as before the migration).
 *
 * Signed-in users (session hint cookie) are also tracked for the admin cart analytics: every change to the cart is turned
 * into `add` / `remove` events by diffing the previous and the next cart (see `@/features/cart-tracking`), batched and
 * posted to `/api/cart/track`. Guests use the cart exactly as before and are never tracked. Tracking can never break the cart:
 * every call into it is guarded and all of its errors are swallowed.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // Always the latest cart. Mutators read it (never an updater function) so that the events are computed OUTSIDE of
  // `setItems` - React StrictMode runs updaters twice in dev, which would double count - and so that several calls in the
  // same tick (e.g. "add selected to cart") compose correctly.
  const itemsRef = useRef<CartItem[]>([]);
  const trackerRef = useRef<CartTracker | null>(null);
  // true when a session already existed at page load (the hydration sync covers that user); false for a guest page load
  const sessionAtLoadRef = useRef(false);

  const getTracker = useCallback((): CartTracker => {
    if (!trackerRef.current) {
      trackerRef.current = createCartTracker({
        send: sendTrackBody,
        sendKeepalive: sendTrackBodyKeepalive,
        getCart: () => toCartLines(itemsRef.current),
        hasSession: hasSessionHint,
      });
    }
    return trackerRef.current;
  }, []);

  // Load after mount (the server render always sees an empty cart, so there is no hydration mismatch). Loading the stored
  // cart is NOT a user action: it emits no events, it only syncs the cart snapshot once when a session exists.
  useEffect(() => {
    const stored = readStorage();
    itemsRef.current = stored;
    setItems(stored);
    setHydrated(true);
    sessionAtLoadRef.current = hasSessionHint();
    try {
      if (sessionAtLoadRef.current) getTracker().syncSnapshot();
    } catch {
      /* tracking is best effort */
    }
  }, [getTracker]);

  // Persist on every change - but never before the stored cart has been loaded.
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* storage full / blocked - the cart still works in memory */
    }
  }, [items, hydrated]);

  // Flush what is queued when the page is hidden / closed (keepalive request, no refresh-retry).
  useEffect(() => {
    const onHide = () => {
      try {
        if (document.visibilityState === 'hidden') trackerRef.current?.flushOnHide();
      } catch {
        /* ignore */
      }
    };
    const onPageHide = () => {
      try {
        trackerRef.current?.flushOnHide();
      } catch {
        /* ignore */
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      trackerRef.current?.dispose();
    };
  }, []);

  // Another account on the same browser: drop the previous user's queue; a login after a guest page load syncs the cart once.
  const authUserId = useContext(AuthContext)?.user?._id ?? null;
  const lastUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastUserIdRef.current;
    lastUserIdRef.current = authUserId;
    try {
      if (previous && previous !== authUserId) {
        trackerRef.current?.reset();
        sessionAtLoadRef.current = false;
      }
      if (authUserId && authUserId !== previous && !sessionAtLoadRef.current && hydrated) getTracker().syncSnapshot();
    } catch {
      /* tracking is best effort */
    }
  }, [authUserId, hydrated, getTracker]);

  /** The single place a cart change goes through: new cart -> state -> events (diff of old vs new). */
  const commit = useCallback(
    (compute: (prev: CartItem[]) => CartItem[]) => {
      const prev = itemsRef.current;
      const next = compute(prev);
      if (next === prev) return;
      itemsRef.current = next;
      setItems(next);
      try {
        const events = diffCarts(toCartLines(prev), toCartLines(next));
        if (events.length > 0) getTracker().track(events);
      } catch {
        /* tracking is best effort */
      }
    },
    [getTracker]
  );

  const addItem = useCallback(
    (ingredient: IngredientDTO, qty = 1) => commit((prev) => addLine(prev, ingredient, qty)),
    [commit]
  );
  const removeItem = useCallback((id: string) => commit((prev) => removeLine(prev, id)), [commit]);
  const updateQuantity = useCallback((id: string, qty: number) => commit((prev) => setLineQuantity(prev, id, qty)), [commit]);
  const incrementQuantity = useCallback((id: string) => commit((prev) => incrementLine(prev, id)), [commit]);
  const decrementQuantity = useCallback((id: string) => commit((prev) => decrementLine(prev, id)), [commit]);
  // Takes no argument on purpose: it is also used directly as an onClick handler.
  const clearCart = useCallback(() => commit((prev) => clearLines(prev)), [commit]);

  const checkout = useCallback(() => {
    const prev = itemsRef.current;
    if (prev.length === 0) return;
    itemsRef.current = [];
    setItems([]);
    try {
      // `purchase` for every line, then send right away together with the (now empty) cart. No `remove` events.
      const tracker = getTracker();
      tracker.track(purchaseEvents(toCartLines(prev)));
      void tracker.flush();
    } catch {
      /* tracking is best effort */
    }
  }, [getTracker]);

  const getCartItem = useCallback((id: string) => items.find((i) => i._id === id), [items]);
  const isInCart = useCallback((id: string) => items.some((i) => i._id === id), [items]);

  const totals = useMemo<CartTotals>(() => {
    const subtotal = items.reduce((sum, i) => sum + i.pricePerUnit * i.quantity, 0);
    const gstAmount = subtotal * GST_RATE;
    return {
      subtotal,
      gstRate: GST_RATE,
      gstAmount,
      total: subtotal + gstAmount,
      itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    };
  }, [items]);

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      addItem,
      removeItem,
      updateQuantity,
      clearCart,
      totals,
      cartItems: items,
      itemCount: totals.itemCount,
      subtotal: totals.subtotal,
      gstAmount: totals.gstAmount,
      gstRate: totals.gstRate,
      total: totals.total,
      addToCart: addItem,
      removeFromCart: removeItem,
      incrementQuantity,
      decrementQuantity,
      getCartItem,
      isInCart,
      checkout,
    }),
    [
      items,
      addItem,
      removeItem,
      updateQuantity,
      clearCart,
      totals,
      incrementQuantity,
      decrementQuantity,
      getCartItem,
      isInCart,
      checkout,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within a CartProvider');
  return ctx;
}

export default CartContext;
