import type { NextResponse } from 'next/server';
import { User, type IUser, type IUserProfile } from '@/models/User';
import type { AuthUser, UserProfile } from '@/types/user';
import { setAuthCookies } from './cookies';
import { sha256Hex } from './password';
import { signAccessToken, signRefreshToken } from './tokens';

type UserLike = Pick<IUser, '_id' | 'name' | 'email' | 'role' | 'tokenVersion'>;

/** Shapes a User document / lean object into the AuthUser DTO the browser receives. */
export function toAuthUser(user: {
  _id: unknown;
  name: string;
  email: string;
  role?: string;
  favorites?: unknown[];
  profile?: Partial<IUserProfile> | null;
  createdAt?: Date | string;
}): AuthUser {
  const profile = (user.profile ?? {}) as Partial<IUserProfile>;
  return {
    _id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role === 'admin' ? 'admin' : 'user',
    favorites: (user.favorites ?? []).map((f) => String(f)),
    profile: {
      dietType: profile.dietType ?? 'none',
      allergens: [...(profile.allergens ?? [])],
      intolerances: [...(profile.intolerances ?? [])],
      dislikedIngredients: [...(profile.dislikedIngredients ?? [])],
      cuisinePreferences: [...(profile.cuisinePreferences ?? [])],
      healthGoal: profile.healthGoal ?? 'maintain',
      activityLevel: profile.activityLevel ?? 'moderate',
      sex: profile.sex,
      age: profile.age,
      heightCm: profile.heightCm,
      weightKg: profile.weightKg,
      dailyCalorieTarget: profile.dailyCalorieTarget,
      macroTargets: profile.macroTargets
        ? {
            proteinG: profile.macroTargets.proteinG,
            carbsG: profile.macroTargets.carbsG,
            fatG: profile.macroTargets.fatG,
          }
        : undefined,
      weeklyBudget: profile.weeklyBudget,
      householdSize: profile.householdSize ?? 1,
      cookingSkill: profile.cookingSkill ?? 'intermediate',
    } satisfies UserProfile,
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : undefined,
  };
}

/**
 * Issues a fresh access + refresh token pair for `user`, stores the SHA-256 of the refresh token on the
 * user (rotation: the previous refresh token stops working) and sets both cookies on `res`.
 */
export async function issueSession(user: UserLike, res: NextResponse): Promise<void> {
  const sub = String(user._id);
  const tv = user.tokenVersion ?? 0;
  const [access, refresh] = await Promise.all([
    signAccessToken({ sub, role: user.role, tv }),
    signRefreshToken({ sub, tv }),
  ]);
  await User.updateOne({ _id: user._id }, { $set: { refreshTokenHash: sha256Hex(refresh) } });
  setAuthCookies(res, { access, refresh });
}
