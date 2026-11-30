import { Schema, model, models, type Model, type Types } from 'mongoose';

export const SHOPPING_SOURCE_TYPES = ['manual', 'meal_plan', 'recipes'] as const;
export type ShoppingSourceType = (typeof SHOPPING_SOURCE_TYPES)[number];
export const SHOPPING_ITEM_ADDED_BY = ['auto', 'user', 'ai'] as const;
export type ShoppingItemAddedBy = (typeof SHOPPING_ITEM_ADDED_BY)[number];
export const SHOPPING_LIST_STATUSES = ['active', 'completed', 'archived'] as const;
export type ShoppingListStatus = (typeof SHOPPING_LIST_STATUSES)[number];

export interface IShoppingItem {
  _id?: Types.ObjectId;
  name: string;
  foodId?: string;
  quantity: number;
  unit: string;
  /** One of AISLES from `@/lib/food`. */
  aisle: string;
  /** INR. */
  estimatedCost: number;
  checked: boolean;
  /** Already covered by the user's pantry stock. */
  inPantry: boolean;
  /** Link to the store catalogue (Ingredient) when it can be bought in the app. */
  storeIngredient?: Types.ObjectId;
  notes?: string;
  addedBy: ShoppingItemAddedBy;
}

/** A grocery list. Owned by the shopping-list feature. */
export interface IShoppingList {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  name: string;
  source: { type: ShoppingSourceType; mealPlan?: Types.ObjectId; recipes?: Types.ObjectId[] };
  items: IShoppingItem[];
  totals: { estimatedCost: number; itemCount: number };
  status: ShoppingListStatus;
  createdAt: Date;
  updatedAt: Date;
}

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
});

// A path called `type` must be declared as { type: { type: String } }, so `source` gets its own sub-schema.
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
    items: { type: [shoppingItemSchema], default: [] },
    totals: {
      estimatedCost: { type: Number, default: 0, min: 0 },
      itemCount: { type: Number, default: 0, min: 0 },
    },
    status: { type: String, enum: SHOPPING_LIST_STATUSES, default: 'active' },
  },
  { timestamps: true }
);

shoppingListSchema.index({ user: 1, status: 1, updatedAt: -1 });

export const ShoppingList =
  (models.ShoppingList as Model<IShoppingList>) || model<IShoppingList>('ShoppingList', shoppingListSchema);
