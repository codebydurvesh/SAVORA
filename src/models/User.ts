import { Schema, model, models, type Model, type Types } from 'mongoose';
import type { AllergenId, DietId } from '@/lib/food';
import { hashPassword } from '@/lib/auth/password';
import { ACTIVITY_LEVELS, COOKING_SKILLS, HEALTH_GOALS, SEXES, USER_ROLES } from '@/lib/constants';

export interface IUserProfile {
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
  weeklyBudget?: number;
  householdSize: number;
  cookingSkill: 'beginner' | 'intermediate' | 'advanced';
}

export interface IUserSecurity {
  failedLoginAttempts: number;
  lockUntil?: Date;
  lastLoginAt?: Date;
  lastLoginIp?: string;
  passwordChangedAt?: Date;
}

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  /** bcrypt hash (select: false) */
  password: string;
  favorites: Types.ObjectId[];
  role: 'user' | 'admin';
  /** SHA-256 of the current refresh token (select: false) */
  refreshTokenHash?: string;
  tokenVersion: number;
  /**
   * Set by an administrator. Separate from `security.lockUntil` (the temporary brute-force lockout): a blocked account
   * cannot sign in, refresh or use an old access token until it is unblocked. Legacy documents have no field = not
   * blocked, so queries use `{ blocked: { $ne: true } }` instead of `{ blocked: false }`.
   */
  blocked: boolean;
  blockedAt?: Date;
  blockedBy?: Types.ObjectId;
  security: IUserSecurity;
  profile: IUserProfile;
  createdAt: Date;
  updatedAt: Date;
}

const macroTargetsSchema = new Schema(
  {
    proteinG: { type: Number, min: 0 },
    carbsG: { type: Number, min: 0 },
    fatG: { type: Number, min: 0 },
  },
  { _id: false }
);

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [50, 'Name cannot exceed 50 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false, // never returned by default
    },
    favorites: [{ type: Schema.Types.ObjectId, ref: 'Recipe' }],

    role: { type: String, enum: USER_ROLES, default: 'user' },
    refreshTokenHash: { type: String, select: false },
    tokenVersion: { type: Number, default: 0 },
    blocked: { type: Boolean, default: false },
    blockedAt: { type: Date },
    blockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    security: {
      failedLoginAttempts: { type: Number, default: 0 },
      lockUntil: { type: Date },
      lastLoginAt: { type: Date },
      lastLoginIp: { type: String },
      passwordChangedAt: { type: Date },
    },

    profile: {
      dietType: { type: String, default: 'none' },
      allergens: { type: [String], default: [] },
      intolerances: { type: [String], default: [] },
      dislikedIngredients: { type: [String], default: [] },
      cuisinePreferences: { type: [String], default: [] },
      healthGoal: { type: String, enum: HEALTH_GOALS, default: 'maintain' },
      activityLevel: { type: String, enum: ACTIVITY_LEVELS, default: 'moderate' },
      sex: { type: String, enum: SEXES },
      age: { type: Number, min: 1, max: 120 },
      heightCm: { type: Number, min: 50, max: 260 },
      weightKg: { type: Number, min: 10, max: 500 },
      dailyCalorieTarget: { type: Number, min: 0 },
      macroTargets: { type: macroTargetsSchema },
      weeklyBudget: { type: Number, min: 0 },
      householdSize: { type: Number, default: 1, min: 1, max: 30 },
      cookingSkill: { type: String, enum: COOKING_SKILLS, default: 'intermediate' },
    },
  },
  { timestamps: true }
);

// Hash the password whenever it is set / changed.
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  try {
    this.password = await hashPassword(this.password);
    if (!this.isNew) this.security.passwordChangedAt = new Date();
    next();
  } catch (err) {
    next(err as Error);
  }
});

export const User = (models.User as Model<IUser>) || model<IUser>('User', userSchema);
