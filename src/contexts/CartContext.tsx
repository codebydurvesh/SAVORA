'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { GST_RATE } from '@/lib/constants';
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

/** Shopping cart state, persisted in localStorage under `savora_cart` (same key as before the migration). */
export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [hydrated, setHydrated] = useState(false);

  // Load after mount (the server render always sees an empty cart, so there is no hydration mismatch).
  useEffect(() => {
    setItems(readStorage());
    setHydrated(true);
  }, []);

  // Persist on every change - but never before the stored cart has been loaded.
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* storage full / blocked - the cart still works in memory */
    }
  }, [items, hydrated]);

  const addItem = useCallback((ingredient: IngredientDTO, qty = 1) => {
    setItems((prev) => {
      const existing = prev.find((i) => i._id === ingredient._id);
      if (existing) {
        return prev.map((i) => (i._id === ingredient._id ? { ...i, quantity: i.quantity + qty } : i));
      }
      return [...prev, { ...ingredient, quantity: qty }];
    });
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((i) => i._id !== id));
  }, []);

  const updateQuantity = useCallback((id: string, qty: number) => {
    setItems((prev) =>
      qty <= 0 ? prev.filter((i) => i._id !== id) : prev.map((i) => (i._id === id ? { ...i, quantity: qty } : i))
    );
  }, []);

  const incrementQuantity = useCallback((id: string) => {
    setItems((prev) => prev.map((i) => (i._id === id ? { ...i, quantity: i.quantity + 1 } : i)));
  }, []);

  const decrementQuantity = useCallback((id: string) => {
    setItems((prev) => {
      const item = prev.find((i) => i._id === id);
      if (item && item.quantity <= 1) return prev.filter((i) => i._id !== id);
      return prev.map((i) => (i._id === id ? { ...i, quantity: i.quantity - 1 } : i));
    });
  }, []);

  const clearCart = useCallback(() => setItems([]), []);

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
