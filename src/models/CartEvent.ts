import { Schema, model, models, type Model, type Types } from 'mongoose';
import { CART_ACTIONS, type CartAction } from '@/features/admin/types';

/** Seconds a cart event lives (180 days). */
export const CART_EVENT_TTL_SECONDS = 60 * 60 * 24 * 180;

/**
 * One storefront cart action (add / remove / purchase) of a signed-in user. The ingredient's name, category and image are
 * copied in at write time so the admin analytics survive later edits or deletes of the catalogue entry, and `unitPrice`
 * always comes from the Ingredient collection (the client never sends a price). Owned by the cart-analytics feature;
 * the owner path is named `user` so `deleteUserData` removes a deleted account's events.
 */
export interface ICartEvent {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  ingredient: Types.ObjectId;
  name: string;
  category: string;
  imageUrl: string;
  action: CartAction;
  /** units added / removed / purchased */
  quantity: number;
  /** INR per catalogue unit when the event happened */
  unitPrice: number;
  /** demo data written by `src/lib/seed/modules/cart-analytics.ts` */
  seeded?: boolean;
  createdAt: Date;
}

const cartEventSchema = new Schema<ICartEvent>({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
  name: { type: String, required: true, trim: true, maxlength: 200 },
  category: { type: String, default: 'Other', maxlength: 60 },
  imageUrl: { type: String, default: '', maxlength: 2000 },
  action: { type: String, enum: CART_ACTIONS, required: true },
  quantity: { type: Number, required: true, min: 1, max: 999, validate: { validator: Number.isInteger, message: 'Quantity must be a whole number' } },
  unitPrice: { type: Number, required: true, min: 0 },
  seeded: { type: Boolean },
  // Explicit (no `timestamps` option) so the seed can back-date events and insertMany keeps the given value.
  createdAt: { type: Date, default: Date.now, required: true },
});

// The TTL index doubles as the plain createdAt index (a second `{ createdAt: 1 }` index would conflict with it).
cartEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: CART_EVENT_TTL_SECONDS });
cartEventSchema.index({ action: 1, createdAt: -1 });

export const CartEvent = (models.CartEvent as Model<ICartEvent>) || model<ICartEvent>('CartEvent', cartEventSchema);
