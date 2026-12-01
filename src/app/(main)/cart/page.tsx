'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, CheckCircle, Minus, Package, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { SmartImage } from '@/components/ui';
import { useCart } from '@/contexts/CartContext';

/** Cart page: cart items, quantities and the order summary. */
export default function CartPage() {
  const {
    cartItems,
    itemCount,
    subtotal,
    gstAmount,
    gstRate,
    total,
    incrementQuantity,
    decrementQuantity,
    removeFromCart,
    clearCart,
    checkout,
  } = useCart();

  const [showConfirmation, setShowConfirmation] = useState(false);

  const handleConfirmOrder = () => {
    setShowConfirmation(true);
    // Empty the cart after a short delay (same behaviour as before); checkout() also records the purchase for the admin analytics.
    setTimeout(() => checkout(), 500);
  };

  const closeConfirmation = () => setShowConfirmation(false);

  // Empty cart state
  if (cartItems.length === 0 && !showConfirmation) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="py-16 text-center">
          <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.5 }}>
            <ShoppingBag className="mx-auto mb-6 h-20 w-20 text-savora-brown-300" />
            <h1 className="mb-2 text-2xl font-serif font-bold text-savora-brown-800">Your cart is empty</h1>
            <p className="mb-8 text-savora-brown-500">Looks like you haven&apos;t added any ingredients yet</p>
            <Link href="/shopping" className="btn-primary inline-flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" />
              Start Shopping
            </Link>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8">
        <Link
          href="/shopping"
          className="mb-4 inline-flex items-center gap-2 text-savora-brown-500 transition-colors hover:text-savora-green-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Continue Shopping
        </Link>
        <h1 className="text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Shopping Cart</h1>
        <p className="mt-1 text-savora-brown-500">
          {itemCount} {itemCount === 1 ? 'item' : 'items'} in your cart
        </p>
      </div>

      <div className="flex flex-col gap-8 lg:flex-row">
        {/* Cart items */}
        <div className="flex-1">
          <div className="card">
            <AnimatePresence mode="popLayout">
              {cartItems.map((item) => (
                <motion.div
                  key={item._id}
                  layout
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="flex items-center gap-4 border-b border-savora-beige-200 py-4 last:border-0"
                >
                  <SmartImage src={item.image?.url} alt={item.name} className="h-20 w-20 rounded-xl object-cover" />

                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-medium text-savora-brown-800">{item.name}</h3>
                    <p className="text-sm text-savora-brown-500">
                      ₹{item.pricePerUnit} per {item.unit}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => decrementQuantity(item._id)}
                      aria-label={`Decrease ${item.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                    >
                      <Minus className="h-4 w-4 text-savora-brown-600" />
                    </button>
                    <span className="w-8 text-center font-medium text-savora-brown-800">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => incrementQuantity(item._id)}
                      aria-label={`Increase ${item.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                    >
                      <Plus className="h-4 w-4 text-savora-brown-600" />
                    </button>
                  </div>

                  <div className="w-24 text-right">
                    <p className="font-semibold text-savora-brown-800">₹{(item.pricePerUnit * item.quantity).toFixed(2)}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeFromCart(item._id)}
                    className="p-2 text-savora-brown-400 transition-colors hover:text-red-500"
                    aria-label="Remove item"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>

            {cartItems.length > 0 && (
              <div className="mt-4 border-t border-savora-beige-200 pt-4">
                <button
                  type="button"
                  onClick={clearCart}
                  className="text-sm text-savora-brown-500 transition-colors hover:text-red-500"
                >
                  Clear all items
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Order summary */}
        <div className="lg:w-96">
          <div className="card sticky top-24">
            <h2 className="mb-6 text-xl font-serif font-semibold text-savora-brown-800">Order Summary</h2>

            <div className="mb-6 space-y-3">
              <div className="flex justify-between text-savora-brown-600">
                <span>Subtotal</span>
                <span>₹{subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-savora-brown-600">
                <span>GST ({(gstRate * 100).toFixed(0)}%)</span>
                <span>₹{gstAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-savora-brown-600">
                <span>Delivery</span>
                <span className="text-savora-green-600">Free</span>
              </div>
            </div>

            <div className="mb-6 border-t border-savora-beige-200 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-lg font-semibold text-savora-brown-800">Total</span>
                <span className="text-2xl font-bold text-savora-brown-800">₹{total.toFixed(2)}</span>
              </div>
              <p className="mt-1 text-xs text-savora-brown-500">Including GST</p>
            </div>

            <button type="button" onClick={handleConfirmOrder} className="btn-primary w-full py-4 text-lg">
              Confirm Order
            </button>

            <p className="mt-4 text-center text-xs text-savora-brown-400">
              By placing this order, you agree to our terms of service
            </p>
          </div>
        </div>
      </div>

      {/* Confirmation modal */}
      <AnimatePresence>
        {showConfirmation && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
            onClick={closeConfirmation}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Order confirmed"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              transition={{ type: 'spring', damping: 20, stiffness: 300 }}
              className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.2, type: 'spring', damping: 10 }}
                className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-savora-green-100"
              >
                <CheckCircle className="h-10 w-10 text-savora-green-600" />
              </motion.div>

              <h2 className="mb-2 text-2xl font-serif font-bold text-savora-brown-800">Order Confirmed!</h2>
              <p className="mb-6 text-savora-brown-500">
                Thank you for your order. Your fresh ingredients will be delivered soon.
              </p>

              <div className="mb-6 flex items-center justify-center gap-3 rounded-xl bg-savora-beige-50 p-4">
                <Package className="h-6 w-6 text-savora-green-600" />
                <span className="text-savora-brown-600">Estimated delivery: 2-3 business days</span>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/shopping"
                  className="btn-secondary flex flex-1 items-center justify-center text-center"
                  onClick={closeConfirmation}
                >
                  Continue Shopping
                </Link>
                <Link href="/" className="btn-primary flex flex-1 items-center justify-center" onClick={closeConfirmation}>
                  Go Home
                </Link>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
