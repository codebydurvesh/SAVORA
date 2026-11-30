import type { AllergenId, DietId, Nutrients } from '@/lib/food';
import type { IngredientCategory, RecipeCategory, RecipeDietType, RecipeDifficulty, RecipeSource } from '@/lib/constants';

export interface RecipeIngredientDTO {
  _id?: string;
  name: string;
  quantity: string;
  /** filled by enrichRecipe() */
  amount?: number;
  unit?: string;
  grams?: number;
  foodId?: string;
}

export interface RecipeStepDTO {
  _id?: string;
  stepNumber: number;
  instruction: string;
}

export interface RecipeCommentDTO {
  _id?: string;
  user: string | { _id: string; name: string } | null;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface RecipeNutritionDTO {
  perServing: Nutrients;
  total: Nutrients;
  /** 0..1 - share of ingredients that were recognised */
  coverage: number;
  computedAt: string;
}

export interface RecipeDTO {
  _id: string;
  title: string;
  description: string;
  image: { url: string; publicId?: string };
  ingredients: RecipeIngredientDTO[];
  steps: RecipeStepDTO[];
  prepTime: number;
  cookTime: number;
  servings: number;
  difficulty: RecipeDifficulty;
  category: RecipeCategory;
  dietType: RecipeDietType;
  likes: string[];
  comments: RecipeCommentDTO[];
  author?: string | { _id: string; name: string } | null;

  // virtuals
  totalTime?: number;
  likeCount?: number;
  commentCount?: number;

  // ARCHITECTURE section 5 additions (all optional for old documents)
  cuisine?: string;
  tags?: string[];
  source?: RecipeSource;
  nutrition?: RecipeNutritionDTO;
  allergens?: AllergenId[];
  dietTags?: DietId[];
  estimatedCost?: { total: number; perServing: number; currency: 'INR' };
  /** set on saved variants (e.g. vegan / gluten-free) - id of the original recipe */
  variantOf?: string;

  createdAt?: string;
  updatedAt?: string;
}

/** A store ingredient (Shopping page + Cart). */
export interface IngredientDTO {
  _id: string;
  name: string;
  image: { url: string; publicId?: string };
  category: IngredientCategory;
  unit: string;
  pricePerUnit: number;
  stock: number;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}
