import type { HydratedDocument } from 'mongoose';
import type { IUser } from '@/models/User';
import type {
  IngredientCategory,
  RecipeCategory,
  RecipeDietType,
  RecipeDifficulty,
} from '@/lib/constants';

export interface SeedIngredient {
  name: string;
  image: { url: string; publicId?: string };
  category: IngredientCategory;
  unit: string;
  pricePerUnit: number;
  stock: number;
  description?: string;
}

/** A seed recipe as it was in the old controller (the author is attached when inserting). */
export interface SeedRecipe {
  title: string;
  description: string;
  image: { url: string; publicId?: string };
  ingredients: { name: string; quantity: string }[];
  steps: { stepNumber: number; instruction: string }[];
  prepTime: number;
  cookTime: number;
  servings: number;
  difficulty: RecipeDifficulty;
  category: RecipeCategory;
  dietType: RecipeDietType;
}

export type SeedUserDoc = HydratedDocument<IUser>;

export interface SeedContext {
  /** --force: overwrite seeded content with the source data again */
  force: boolean;
  log: (message: string) => void;
  users: {
    /** null when SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are not configured */
    admin: SeedUserDoc | null;
    /** null when SEED_DEMO_EMAIL / SEED_DEMO_PASSWORD are not configured */
    demo: SeedUserDoc | null;
    /** savora@recipes.com - author of the seeded recipes (cannot log in) */
    system: SeedUserDoc;
  };
}

/** Every file in src/lib/seed/modules/*.ts default-exports (or exports `seedModule`) one of these. */
export interface SeedModule {
  name: string;
  /** ascending; core = 0, feature modules 10..90 */
  order: number;
  run(ctx: SeedContext): Promise<string>;
}
