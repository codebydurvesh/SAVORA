import { Schema, model, models, type Model, type Types } from 'mongoose';

export const PANTRY_LOCATIONS = ['pantry', 'fridge', 'freezer'] as const;
export type PantryLocation = (typeof PANTRY_LOCATIONS)[number];
export const PANTRY_STATUSES = ['active', 'consumed', 'wasted', 'donated'] as const;
export type PantryStatus = (typeof PANTRY_STATUSES)[number];

/** One purchase / stock entry in a user's kitchen (food-waste reduction feature). Owned by the pantry feature. */
export interface IPantryItem {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  name: string;
  /** Catalogue id from `@/lib/food` when the item was recognised (e.g. 'paneer'). */
  foodId?: string;
  quantity: number;
  unit: string;
  category: string;
  location: PantryLocation;
  purchasedAt: Date;
  expiresAt: Date;
  opened: boolean;
  status: PantryStatus;
  /** INR paid. */
  price?: number;
  notes?: string;
  consumedAt?: Date;
  wastedAt?: Date;
  wasteReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const pantryItemSchema = new Schema<IPantryItem>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: [true, 'Item name is required'], trim: true, maxlength: 120 },
    foodId: { type: String, trim: true },
    quantity: { type: Number, required: true, min: 0, default: 1 },
    unit: { type: String, trim: true, default: 'piece', maxlength: 20 },
    category: { type: String, trim: true, default: 'other', maxlength: 40 },
    location: { type: String, enum: PANTRY_LOCATIONS, default: 'pantry' },
    purchasedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: [true, 'Expiry date is required'], index: true },
    opened: { type: Boolean, default: false },
    status: { type: String, enum: PANTRY_STATUSES, default: 'active' },
    price: { type: Number, min: 0 },
    notes: { type: String, trim: true, maxlength: 500 },
    consumedAt: { type: Date },
    wastedAt: { type: Date },
    wasteReason: { type: String, trim: true, maxlength: 200 },
  },
  { timestamps: true }
);

// "What expires soon for this user?" and "show my active stock".
pantryItemSchema.index({ user: 1, status: 1, expiresAt: 1 });
pantryItemSchema.index({ user: 1, location: 1, status: 1 });
// Waste reports ("what did I waste this month?").
pantryItemSchema.index({ user: 1, wastedAt: -1 }, { sparse: true });

export const PantryItem =
  (models.PantryItem as Model<IPantryItem>) || model<IPantryItem>('PantryItem', pantryItemSchema);
