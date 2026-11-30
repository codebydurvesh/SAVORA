import { Schema, model, models, type Model, type Types } from 'mongoose';
import type { AllergenId, DietId, Nutrients } from '@/lib/food';
import {
  RECIPE_CATEGORIES,
  RECIPE_DIET_TYPES,
  RECIPE_DIFFICULTIES,
  RECIPE_SOURCES,
  type RecipeCategory,
  type RecipeDietType,
  type RecipeDifficulty,
  type RecipeSource,
} from '@/lib/constants';

export interface IRecipeIngredient {
  _id?: Types.ObjectId;
  name: string;
  quantity: string;
  /** filled by enrichRecipe() */
  amount?: number;
  unit?: string;
  grams?: number;
  foodId?: string;
}

export interface IRecipeStep {
  _id?: Types.ObjectId;
  stepNumber: number;
  instruction: string;
}

export interface IRecipeComment {
  _id?: Types.ObjectId;
  user: Types.ObjectId;
  text: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IRecipe {
  _id: Types.ObjectId;
  title: string;
  description: string;
  image: { url: string; publicId?: string };
  ingredients: IRecipeIngredient[];
  steps: IRecipeStep[];
  prepTime: number;
  cookTime: number;
  servings: number;
  difficulty: RecipeDifficulty;
  category: RecipeCategory;
  dietType: RecipeDietType;
  likes: Types.ObjectId[];
  comments: IRecipeComment[];
  author: Types.ObjectId;

  cuisine?: string;
  tags: string[];
  source: RecipeSource;
  nutrition?: { perServing: Nutrients; total: Nutrients; coverage: number; computedAt: Date };
  allergens: AllergenId[];
  dietTags: DietId[];
  estimatedCost?: { total: number; perServing: number; currency: 'INR' };
  /** set on saved variants (e.g. vegan / gluten-free) - points at the original recipe */
  variantOf?: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;

  // virtuals
  totalTime?: number;
  likeCount?: number;
  commentCount?: number;
}

const commentSchema = new Schema<IRecipeComment>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: {
      type: String,
      required: [true, 'Comment text is required'],
      trim: true,
      maxlength: [500, 'Comment cannot exceed 500 characters'],
    },
  },
  { timestamps: true }
);

const nutrientFields = {
  calories: { type: Number, default: 0 },
  protein: { type: Number, default: 0 },
  carbs: { type: Number, default: 0 },
  fat: { type: Number, default: 0 },
  fiber: { type: Number, default: 0 },
  sugar: { type: Number, default: 0 },
  sodium: { type: Number, default: 0 },
  saturatedFat: { type: Number, default: 0 },
  cholesterol: { type: Number, default: 0 },
};

const nutrientsSchema = new Schema(nutrientFields, { _id: false });

const nutritionSchema = new Schema(
  {
    perServing: { type: nutrientsSchema, required: true },
    total: { type: nutrientsSchema, required: true },
    coverage: { type: Number, default: 0, min: 0, max: 1 },
    computedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const estimatedCostSchema = new Schema(
  {
    total: { type: Number, default: 0 },
    perServing: { type: Number, default: 0 },
    currency: { type: String, enum: ['INR'], default: 'INR' },
  },
  { _id: false }
);

const recipeSchema = new Schema<IRecipe>(
  {
    title: {
      type: String,
      required: [true, 'Recipe title is required'],
      trim: true,
      maxlength: [100, 'Title cannot exceed 100 characters'],
    },
    description: {
      type: String,
      required: [true, 'Recipe description is required'],
      trim: true,
      maxlength: [500, 'Description cannot exceed 500 characters'],
    },
    image: {
      url: { type: String, required: [true, 'Recipe image is required'] },
      // optional: AI-generated recipes have no upload
      publicId: { type: String },
    },
    ingredients: [
      {
        name: { type: String, required: true, trim: true },
        quantity: { type: String, required: true, trim: true },
        amount: { type: Number },
        unit: { type: String },
        grams: { type: Number },
        foodId: { type: String },
      },
    ],
    steps: [
      {
        stepNumber: { type: Number, required: true },
        instruction: { type: String, required: true, trim: true },
      },
    ],
    prepTime: { type: Number, default: 0 }, // minutes
    cookTime: { type: Number, default: 0 }, // minutes
    servings: { type: Number, default: 1 },
    difficulty: { type: String, enum: RECIPE_DIFFICULTIES, default: 'Medium' },
    category: { type: String, enum: RECIPE_CATEGORIES, default: 'Lunch' },
    dietType: { type: String, enum: RECIPE_DIET_TYPES, default: 'Balanced' },
    likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    comments: [commentSchema],
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },

    cuisine: { type: String, trim: true, maxlength: 60 },
    tags: { type: [String], default: [] },
    source: { type: String, enum: RECIPE_SOURCES, default: 'user' },
    nutrition: { type: nutritionSchema },
    allergens: { type: [String], default: [] },
    dietTags: { type: [String], default: [] },
    estimatedCost: { type: estimatedCostSchema },
    variantOf: { type: Schema.Types.ObjectId, ref: 'Recipe', index: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

recipeSchema.virtual('totalTime').get(function () {
  return (this.prepTime || 0) + (this.cookTime || 0);
});
recipeSchema.virtual('likeCount').get(function () {
  return this.likes?.length ?? 0;
});
recipeSchema.virtual('commentCount').get(function () {
  return this.comments?.length ?? 0;
});

recipeSchema.index({ createdAt: -1 });
recipeSchema.index({ category: 1, dietType: 1 });
recipeSchema.index({ author: 1 });
recipeSchema.index({ source: 1, title: 1 });
// multikey indexes used by the dietary / pantry / substitution features
recipeSchema.index({ allergens: 1 });
recipeSchema.index({ dietTags: 1 });
recipeSchema.index({ 'ingredients.foodId': 1 });

export const Recipe = (models.Recipe as Model<IRecipe>) || model<IRecipe>('Recipe', recipeSchema);
