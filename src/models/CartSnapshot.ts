import { Schema, model, models, type Model, type Types } from 'mongoose';

export interface ICartSnapshotItem {
  ingredient: Types.ObjectId;
  name: string;
  quantity: number;
  /** INR per catalogue unit, read from the Ingredient collection when the snapshot was written */
  unitPrice: number;
}

/**
 * The user's CURRENT shopping cart as last reported by the storefront (one document per user, replaced on every sync).
 * Drives the "cart value" section of the admin analytics. Owner path `user` (see `deleteUserData`).
 */
export interface ICartSnapshot {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  items: ICartSnapshotItem[];
  /** total units in the cart */
  itemCount: number;
  /** INR, before GST */
  subtotal: number;
  /** INR, subtotal + GST (GST_RATE) */
  total: number;
  updatedAt: Date;
}

const cartSnapshotSchema = new Schema<ICartSnapshot>({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  items: {
    type: [
      new Schema<ICartSnapshotItem>(
        {
          ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
          name: { type: String, required: true, maxlength: 200 },
          quantity: { type: Number, required: true, min: 1, max: 999 },
          unitPrice: { type: Number, required: true, min: 0 },
        },
        { _id: false }
      ),
    ],
    default: [],
    validate: { validator: (v: unknown[]) => v.length <= 100, message: 'A cart snapshot holds at most 100 lines' },
  },
  itemCount: { type: Number, default: 0, min: 0 },
  subtotal: { type: Number, default: 0, min: 0 },
  total: { type: Number, default: 0, min: 0 },
  // Explicit (no `timestamps` option): the sync sets it on every replace and the seed back-dates it.
  updatedAt: { type: Date, default: Date.now },
});

// "Biggest active carts" (admin analytics).
cartSnapshotSchema.index({ itemCount: 1, total: -1 });

export const CartSnapshot =
  (models.CartSnapshot as Model<ICartSnapshot>) || model<ICartSnapshot>('CartSnapshot', cartSnapshotSchema);
