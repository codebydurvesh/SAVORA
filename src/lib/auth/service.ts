import type { NextResponse } from 'next/server';
import { User, type IUser, type IUserProfile } from '@/models/User';
import { RefreshSession } from '@/models/RefreshSession';
import { setDeviceCookie, trustDevice } from '@/lib/security/device';
import type { AuthUser, UserProfile } from '@/types/user';
import { setAuthCookies } from './cookies';
import { refreshTtlSec } from './constants';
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


export interface IssueSessionContext {
  ip?: string;
  userAgent?: string;
  /** the `savora_did` cookie the browser sent (reused when it is already trusted for this user) */
  deviceToken?: string | null;
  /** set false to skip registering the browser as a trusted device */
  trustDevice?: boolean;
}

const MAX_SESSIONS_PER_USER = 10;

/**
 * Starts a NEW session (a fresh refresh-token family) for `user` and sets the cookies on `res`:
 *  - access token (15 min, carries the family id as `sid`) + refresh token (7 d, carries `fam`)
 *  - `RefreshSession` stores only the SHA-256 of the refresh token; `User.refreshTokenHash` mirrors the newest hash
 *  - the browser becomes a trusted device (`savora_did`) so smart lockout recognises the owner later
 * Each login gets its own family, so signing in on a phone never signs out the laptop and session fixation is impossible.
 */
export async function issueSession(user: UserLike, res: NextResponse, ctx: IssueSessionContext = {}): Promise<void> {
  const sub = String(user._id);
  const tv = user.tokenVersion ?? 0;
  const familyId = crypto.randomUUID();
  const [refresh, access] = await Promise.all([
    signRefreshToken({ sub, tv, fam: familyId }),
    signAccessToken({ sub, role: user.role, tv, sid: familyId }),
  ]);

  const now = new Date();
  const hash = sha256Hex(refresh);
  await RefreshSession.create({
    user: user._id,
    familyId,
    currentHash: hash,
    rotatedAt: now,
    lastUsedAt: now,
    ip: ctx.ip,
    userAgent: ctx.userAgent?.slice(0, 200),
    expireAt: new Date(now.getTime() + refreshTtlSec() * 1000),
  });
  await User.updateOne({ _id: user._id }, { $set: { refreshTokenHash: hash } });

  const stale = await RefreshSession.find({ user: user._id }).sort({ createdAt: -1 }).skip(MAX_SESSIONS_PER_USER).select('_id').lean();
  if (stale.length) await RefreshSession.deleteMany({ _id: { $in: stale.map((s) => s._id) } });

  setAuthCookies(res, { access, refresh });

  if (ctx.trustDevice !== false) {
    const device = await trustDevice(sub, { ip: ctx.ip, userAgent: ctx.userAgent, existingToken: ctx.deviceToken });
    setDeviceCookie(res, device.token);
  }
}
