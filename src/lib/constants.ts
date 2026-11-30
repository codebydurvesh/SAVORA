/** Shared enums used by models, zod schemas and the UI. */

export const RECIPE_CATEGORIES = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert', 'Beverage'] as const;
export type RecipeCategory = (typeof RECIPE_CATEGORIES)[number];

export const RECIPE_DIET_TYPES = ['Balanced', 'Keto', 'Vegan', 'Intermittent', 'Fasting'] as const;
export type RecipeDietType = (typeof RECIPE_DIET_TYPES)[number];

export const RECIPE_DIFFICULTIES = ['Easy', 'Medium', 'Hard'] as const;
export type RecipeDifficulty = (typeof RECIPE_DIFFICULTIES)[number];

export const RECIPE_SOURCES = ['seed', 'user', 'ai'] as const;
export type RecipeSource = (typeof RECIPE_SOURCES)[number];

export const INGREDIENT_CATEGORIES = [
  'Vegetables',
  'Fruits',
  'Dairy',
  'Meat',
  'Seafood',
  'Grains',
  'Spices',
  'Other',
] as const;
export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const HEALTH_GOALS = ['lose', 'maintain', 'gain', 'muscle'] as const;
export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'very_active'] as const;
export const SEXES = ['male', 'female', 'other'] as const;
export const COOKING_SKILLS = ['beginner', 'intermediate', 'advanced'] as const;

/** Email of the user that authors the seeded sample recipes (same as the old backend). */
export const SYSTEM_USER_EMAIL = 'savora@recipes.com';

/** GST applied in the cart (India). */
export const GST_RATE = 0.18;
