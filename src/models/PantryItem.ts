import { Schema, model, models, type Model, type Types } from 'mongoose';

/**
 * Canonical units + sources. Kept in sync with `src/features/pantry/data/constants.ts` by tests/features/pantry/model.test.ts
 * (the model deliberately has no import from a feature, so other features can depend on it freely).
 */
const PANTRY_UNITS = ['g', 'ml', 'piece', 'bunch', 'pack'] as const;
const PANTRY_SOURCES = ['manual', 'quick_add', 'ai_parse', 'shopping_list', 'seed', 'cook'] as const;

export const PANTRY_LOCATIONS = ['pantry', 'fridge', 'freezer'] as const;
export type PantryLocation = (typeof PANTRY_LOCATIONS)[number];
export const PANTRY_STATUSES = ['active', 'consumed', 'wasted', 'donated'] as const;
export type PantryStatus = (typeof PANTRY_STATUSES)[number];

/**
 * One purchase / stock entry in a user's kitchen (food-waste reduction feature). Owned by the pantry feature.
 *
 * CONTRACT FOR OTHER FEATURES (details in `src/features/pantry/types.ts`):
 *  - `unit` is one of g | ml | piece | bunch | pack; stock grams = quantity * unitGrams when unitGrams is set;
 *  - `expiresAt` = END of an IST calendar day (23:59:59.999 IST = 18:29:59.999Z);
 *  - `price` = total rupees for `originalQuantity`;
 *  - match on `foodId` first. Expired (expiresAt <= now) or non-`active` items are not stock.
 * Fields below marked ADDED extend the ARCHITECTURE section 5 contract (additive only).
 */
export interface IPantryItem {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  name: string;
  /** Catalogue id from `@/lib/food` when the item was recognised (e.g. 'paneer'). */
  foodId?: string;
  quantity: number;
  unit: (typeof PANTRY_UNITS)[number];
  category: string;
  location: PantryLocation;
  purchasedAt: Date;
  expiresAt: Date;
  opened: boolean;
  status: PantryStatus;
  /** Total INR paid for `originalQuantity`. */
  price?: number;
  notes?: string;
  consumedAt?: Date;
  wastedAt?: Date;
  wasteReason?: string;

  // ---- ADDED by the pantry feature ----
  /** Quantity at creation (defaults to `quantity`); value of q units = price * q / originalQuantity. */
  originalQuantity: number;
  /** Grams in ONE unit (undefined = unknown, e.g. a pack of unknown weight). */
  unitGrams?: number;
  openedAt?: Date;
  /** Cooked leftovers (short shelf life). */
  cooked: boolean;
  /** Predicted total life, purchasedAt -> expiresAt, in days (freshness denominator). */
  shelfLifeDays?: number;
  expirySource: 'predicted' | 'manual';
  prediction?: { confidence: 'high' | 'medium' | 'low'; basis: 'food' | 'category' | 'default' | 'cooked'; baseDays: number };
  source: (typeof PANTRY_SOURCES)[number];
  /** Set when the item (or a split-off part of it) is consumed / wasted / donated. */
  resolvedAt?: Date;
  impact?: { grams: number; valueInr: number; co2Kg: number; daysLeftAtResolve: number; rescued: boolean; estimated: boolean };
  createdAt: Date;
  updatedAt: Date;
}

const impactSchema = new Schema(
  {
    grams: { type: Number, default: 0 },
    valueInr: { type: Number, default: 0 },
    co2Kg: { type: Number, default: 0 },
    daysLeftAtResolve: { type: Number, default: 0 },
    rescued: { type: Boolean, default: false },
    estimated: { type: Boolean, default: false },
  },
  { _id: false }
);

const predictionSchema = new Schema(
  {
    confidence: { type: String, enum: ['high', 'medium', 'low'], default: 'medium' },
    basis: { type: String, enum: ['food', 'category', 'default', 'cooked'], default: 'default' },
    baseDays: { type: Number, default: 0 },
  },
  { _id: false }
);

const pantryItemSchema = new Schema<IPantryItem>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: [true, 'Item name is required'], trim: true, maxlength: 120 },
    foodId: { type: String, trim: true },
    quantity: { type: Number, required: true, min: 0, default: 1 },
    unit: { type: String, enum: PANTRY_UNITS, default: 'piece' },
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

    originalQuantity: { type: Number, min: 0 },
    unitGrams: { type: Number, min: 0 },
    openedAt: { type: Date },
    cooked: { type: Boolean, default: false },
    shelfLifeDays: { type: Number, min: 0 },
    expirySource: { type: String, enum: ['predicted', 'manual'], default: 'predicted' },
    prediction: { type: predictionSchema },
    source: { type: String, enum: PANTRY_SOURCES, default: 'manual' },
    resolvedAt: { type: Date },
    impact: { type: impactSchema },
  },
  { timestamps: true }
);

// Inserts from other features (e.g. shopping-list "move to pantry") may omit these; keep them consistent.
pantryItemSchema.pre('validate', function (next) {
  if (this.originalQuantity == null) this.originalQuantity = this.quantity;
  if (!this.category) this.category = 'other';
  if (!this.purchasedAt) this.purchasedAt = new Date();
  next();
});

// "What expires soon for this user?" and "show my active stock".
pantryItemSchema.index({ user: 1, status: 1, expiresAt: 1 });
pantryItemSchema.index({ user: 1, location: 1, status: 1 });
// Waste reports ("what did I waste this month?") and the analytics query.
pantryItemSchema.index({ user: 1, wastedAt: -1 }, { sparse: true });
pantryItemSchema.index({ user: 1, status: 1, resolvedAt: -1 });
// Stock lookups by catalogue food.
pantryItemSchema.index({ user: 1, foodId: 1, status: 1 });

export const PantryItem =
  (models.PantryItem as Model<IPantryItem>) || model<IPantryItem>('PantryItem', pantryItemSchema);
