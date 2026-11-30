import { Schema, model, models, type Model, type Types } from 'mongoose';
import { INGREDIENT_CATEGORIES, type IngredientCategory } from '@/lib/constants';

export interface IIngredient {
  _id: Types.ObjectId;
  name: string;
  image: { url: string; publicId?: string };
  category: IngredientCategory;
  unit: string;
  pricePerUnit: number;
  stock: number;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

/** The store catalogue (Shopping page + Cart). */
const ingredientSchema = new Schema<IIngredient>(
  {
    name: {
      type: String,
      required: [true, 'Ingredient name is required'],
      trim: true,
      unique: true,
    },
    image: {
      url: { type: String, required: [true, 'Ingredient image is required'] },
      publicId: { type: String },
    },
    category: { type: String, enum: INGREDIENT_CATEGORIES, default: 'Other' },
    unit: { type: String, default: 'grams' },
    pricePerUnit: { type: Number, required: [true, 'Price is required'], min: 0 },
    stock: { type: Number, default: 100 },
    description: { type: String, trim: true, maxlength: 200 },
  },
  { timestamps: true }
);

ingredientSchema.index({ category: 1, name: 1 });

export const Ingredient =
  (models.Ingredient as Model<IIngredient>) || model<IIngredient>('Ingredient', ingredientSchema);
