import { Schema, model, models, type Model, type Types } from 'mongoose';

export const SHOPPING_SOURCE_TYPES = ['manual', 'meal_plan', 'recipes'] as const;
export type ShoppingSourceType = (typeof SHOPPING_SOURCE_TYPES)[number];
export const SHOPPING_ITEM_ADDED_BY = ['auto', 'user', 'ai'] as const;
export type ShoppingItemAddedBy = (typeof SHOPPING_ITEM_ADDED_BY)[number];
export const SHOPPING_LIST_STATUSES = ['active', 'completed', 'archived'] as const;
export type ShoppingListStatus = (typeof SHOPPING_LIST_STATUSES)[number];
export const SHOPPING_PRICE_SOURCES = ['store', 'estimate', 'manual', 'none'] as const;
export type ShoppingPriceSource = (typeof SHOPPING_PRICE_SOURCES)[number];
export const SHOPPING_BASE_UNITS = ['g', 'ml', 'piece'] as const;

export interface IShoppingPack {
  label: string;
  size: number;
  count: number;
  loose: boolean;
  bought: number;
  leftover: number;
}

export interface IShoppingItem {
  _id?: Types.ObjectId;
  name: string;
  foodId?: string;
  /**
   * Amount still to be bought for the sources (after pantry subtraction, BEFORE pack rounding), in a BASE unit:
   * `unit` is always 'g' | 'ml' | 'piece' (never kg / L / cups). What is actually bought is `pack.bought`.
   * `inPantry` items keep the full requirement here (informational); `unquantified` ("to taste") items have 0.
   */
  quantity: number;
  unit: string;
  /** One of AISLES from `@/lib/food`. */
  aisle: string;
  /** INR for what is actually bought (`pack.bought`). 0 for inPantry / unquantified / unpriced items. */
  estimatedCost: number;
  checked: boolean;
  /** Already covered by the user's pantry stock. */
  inPantry: boolean;
  /** Link to the store catalogue (Ingredient) when it can be bought in the app. */
  storeIngredient?: Types.ObjectId;
  notes?: string;
  addedBy: ShoppingItemAddedBy;

  // ---- added by the shopping-list feature (additive) ----
  /** canonical aggregation key: food id, else canonical name + '|' + unit */
  key?: string;
  /** total requirement BEFORE pantry subtraction (same unit as `quantity`) */
  grossQty: number;
  /** part of `grossQty` covered by the pantry */
  pantryQty: number;
  /** INR value of the pantry stock used */
  pantryValue: number;
  pantryUse: { item: Types.ObjectId; name: string; qty: number; expiresAt?: Date }[];
  pack?: IShoppingPack;
  priceSource: ShoppingPriceSource;
  /** low-confidence price / quantity (UI shows "~") */
  estimated: boolean;
  /** "to taste" - nothing quantified */
  unquantified: boolean;
  optional: boolean;
  storeMatch?: { score: number; confidence: 'high' | 'medium' | 'low'; unit: string; price: number };
  /** per-recipe contribution (base unit) */
  sources: { recipe?: Types.ObjectId; title: string; qty: number }[];
  prep: string[];
  movedToPantry: boolean;
  pantryItem?: Types.ObjectId;
  purchasedAt?: Date;
}

/** A grocery list. Owned by the shopping-list feature. */
export interface IShoppingList {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  name: string;
  source: { type: ShoppingSourceType; mealPlan?: Types.ObjectId; recipes?: Types.ObjectId[] };
  items: IShoppingItem[];
  totals: {
    estimatedCost: number;
    itemCount: number;
    neededCost: number;
    pantrySavings: number;
    wasteCost: number;
    unpricedCount: number;
  };
  status: ShoppingListStatus;
  /** INR; snapshot of the meal plan's weekly budget or typed by the user */
  budget?: number;
  servings: { recipe: Types.ObjectId; title: string; servings: number }[];
  generation?: { engine: string; at: Date; applyPantry: boolean; warnings: string[]; skippedMeals: number; unparsed: string[] };
  actualTotal?: number;
  completedAt?: Date;
  meta?: { seed?: boolean };
  createdAt: Date;
  updatedAt: Date;
  __v?: number;
}

const packSchema = new Schema<IShoppingPack>(
  {
    label: { type: String, default: '', maxlength: 120 },
    size: { type: Number, default: 0, min: 0 },
    count: { type: Number, default: 0, min: 0 },
    loose: { type: Boolean, default: false },
    bought: { type: Number, default: 0, min: 0 },
    leftover: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const shoppingItemSchema = new Schema<IShoppingItem>({
  name: { type: String, required: [true, 'Item name is required'], trim: true, maxlength: 120 },
  foodId: { type: String, trim: true },
  quantity: { type: Number, default: 1, min: 0 },
  unit: { type: String, trim: true, default: 'piece', maxlength: 20 },
  aisle: { type: String, trim: true, default: 'Other', maxlength: 40 },
  estimatedCost: { type: Number, default: 0, min: 0 },
  checked: { type: Boolean, default: false },
  inPantry: { type: Boolean, default: false },
  storeIngredient: { type: Schema.Types.ObjectId, ref: 'Ingredient' },
  notes: { type: String, trim: true, maxlength: 300 },
  addedBy: { type: String, enum: SHOPPING_ITEM_ADDED_BY, default: 'user' },

  key: { type: String, trim: true, maxlength: 160 },
  grossQty: { type: Number, default: 0, min: 0 },
  pantryQty: { type: Number, default: 0, min: 0 },
  pantryValue: { type: Number, default: 0, min: 0 },
  pantryUse: {
    type: [
      new Schema(
        {
          item: { type: Schema.Types.ObjectId },
          name: { type: String, maxlength: 120 },
          qty: { type: Number, default: 0 },
          expiresAt: { type: Date },
        },
        { _id: false }
      ),
    ],
    default: [],
  },
  pack: { type: packSchema },
  priceSource: { type: String, enum: SHOPPING_PRICE_SOURCES, default: 'none' },
  estimated: { type: Boolean, default: false },
  unquantified: { type: Boolean, default: false },
  optional: { type: Boolean, default: false },
  storeMatch: {
    type: new Schema(
      {
        score: { type: Number, default: 0 },
        confidence: { type: String, enum: ['high', 'medium', 'low'], default: 'low' },
        unit: { type: String, maxlength: 20 },
        price: { type: Number, default: 0 },
      },
      { _id: false }
    ),
  },
  sources: {
    type: [
      new Schema(
        {
          recipe: { type: Schema.Types.ObjectId, ref: 'Recipe' },
          title: { type: String, maxlength: 160 },
          qty: { type: Number, default: 0 },
        },
        { _id: false }
      ),
    ],
    default: [],
  },
  prep: { type: [String], default: [] },
  movedToPantry: { type: Boolean, default: false },
  pantryItem: { type: Schema.Types.ObjectId, ref: 'PantryItem' },
  purchasedAt: { type: Date },
});

// A path called `type` must be declared as { type: { type: String } }, so `source` gets its own sub-schema
// (query it as 'source.type').
const sourceSchema = new Schema<IShoppingList['source']>(
  {
    type: { type: String, enum: SHOPPING_SOURCE_TYPES, default: 'manual' },
    mealPlan: { type: Schema.Types.ObjectId, ref: 'MealPlan' },
    recipes: [{ type: Schema.Types.ObjectId, ref: 'Recipe' }],
  },
  { _id: false }
);

const shoppingListSchema = new Schema<IShoppingList>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: [true, 'List name is required'], trim: true, maxlength: 120 },
    source: { type: sourceSchema, default: () => ({ type: 'manual' }) },
    items: {
      type: [shoppingItemSchema],
      default: [],
      validate: { validator: (v: unknown[]) => v.length <= 300, message: 'A list can hold at most 300 items' },
    },
    totals: {
      estimatedCost: { type: Number, default: 0, min: 0 },
      itemCount: { type: Number, default: 0, min: 0 },
      neededCost: { type: Number, default: 0, min: 0 },
      pantrySavings: { type: Number, default: 0, min: 0 },
      wasteCost: { type: Number, default: 0, min: 0 },
      unpricedCount: { type: Number, default: 0, min: 0 },
    },
    status: { type: String, enum: SHOPPING_LIST_STATUSES, default: 'active' },
    budget: { type: Number, min: 0 },
    servings: {
      type: [
        new Schema(
          {
            recipe: { type: Schema.Types.ObjectId, ref: 'Recipe' },
            title: { type: String, maxlength: 160 },
            servings: { type: Number, default: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    generation: {
      type: new Schema(
        {
          engine: { type: String, default: 'v1' },
          at: { type: Date, default: Date.now },
          applyPantry: { type: Boolean, default: true },
          warnings: { type: [String], default: [] },
          skippedMeals: { type: Number, default: 0 },
          unparsed: { type: [String], default: [] },
        },
        { _id: false }
      ),
    },
    actualTotal: { type: Number, min: 0 },
    completedAt: { type: Date },
    meta: { seed: { type: Boolean } },
  },
  { timestamps: true }
);

shoppingListSchema.index({ user: 1, status: 1, updatedAt: -1 });
shoppingListSchema.index({ user: 1, 'source.mealPlan': 1 });
shoppingListSchema.index({ user: 1, 'meta.seed': 1 });

export const ShoppingList =
  (models.ShoppingList as Model<IShoppingList>) || model<IShoppingList>('ShoppingList', shoppingListSchema);
