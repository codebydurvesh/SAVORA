import type { HydratedDocument } from 'mongoose';
import { signAccessToken } from '@/lib/auth/tokens';
import { User, type IUser, type IUserProfile } from '@/models/User';

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export type CreateTestUserOverrides = Partial<Omit<IUser, 'profile' | 'security' | '_id'>> & {
  /** deep-merged over the default profile */
  profile?: DeepPartial<IUserProfile>;
  security?: Partial<IUser['security']>;
  /** plain-text password (hashed by the model); default `Password123!` */
  password?: string;
};

export const DEFAULT_TEST_PASSWORD = 'Password123!';

/** The profile every test user starts with (matches the model defaults). */
export const DEFAULT_TEST_PROFILE: IUserProfile = {
  dietType: 'none',
  allergens: [],
  intolerances: [],
  dislikedIngredients: [],
  cuisinePreferences: [],
  healthGoal: 'maintain',
  activityLevel: 'moderate',
  householdSize: 1,
  cookingSkill: 'intermediate',
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
}

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Record<string, unknown> | undefined): T {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? deepMerge(out[key] as Record<string, unknown>, value) : value;
  }
  return out as T;
}

let counter = 0;
const runId = Math.random().toString(36).slice(2, 8);

/**
 * Creates a user in the test DB and returns everything needed to call routes as them:
 *   const { user, cookie, authHeader } = await createTestUser({ role: 'admin', profile: { dietType: 'vegan' } });
 *   await callRoute(GET, { cookie });                       // cookie auth
 *   await callRoute(GET, { headers: { authorization: authHeader } });   // bearer auth
 * Default emails are unique per call.
 */
export async function createTestUser(overrides: CreateTestUserOverrides = {}): Promise<{
  user: HydratedDocument<IUser>;
  /** `savora_at=<access token>` - pass as `cookie` to callRoute */
  cookie: string;
  /** `Bearer <access token>` */
  authHeader: string;
  accessToken: string;
  /** the plain-text password */
  password: string;
}> {
  counter += 1;
  const { profile, security, password, ...rest } = overrides;
  const plain = password ?? DEFAULT_TEST_PASSWORD;

  const user = new User({
    name: `Test User ${counter}`,
    email: `user-${runId}-${counter}@test.savora`,
    role: 'user',
    favorites: [],
    ...rest,
    password: plain,
    profile: deepMerge(DEFAULT_TEST_PROFILE as unknown as Record<string, unknown>, profile as Record<string, unknown> | undefined),
    ...(security ? { security } : {}),
  });
  await user.save();

  const accessToken = await signAccessToken({ sub: String(user._id), role: user.role, tv: user.tokenVersion ?? 0 });
  return { user, cookie: `savora_at=${accessToken}`, authHeader: `Bearer ${accessToken}`, accessToken, password: plain };
}
