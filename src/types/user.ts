import type { AllergenId, DietId } from '@/lib/food';

/** Dietary / health profile stored on the user. Edited by the dietary feature, read by everyone. */
export interface UserProfile {
  dietType: DietId | 'none';
  allergens: AllergenId[];
  intolerances: string[];
  dislikedIngredients: string[];
  cuisinePreferences: string[];
  healthGoal: 'lose' | 'maintain' | 'gain' | 'muscle';
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
  sex?: 'male' | 'female' | 'other';
  age?: number;
  heightCm?: number;
  weightKg?: number;
  dailyCalorieTarget?: number;
  macroTargets?: { proteinG: number; carbsG: number; fatG: number };
  /** INR */
  weeklyBudget?: number;
  householdSize: number;
  cookingSkill: 'beginner' | 'intermediate' | 'advanced';
}

/** The user as the browser sees it (`GET /api/auth/me`, login, register). */
export interface AuthUser {
  _id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  favorites: string[];
  profile: UserProfile;
  createdAt?: string;
}
