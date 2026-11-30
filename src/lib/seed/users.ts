import { randomBytes } from 'node:crypto';
import { User } from '@/models/User';
import { SYSTEM_USER_EMAIL } from '@/lib/constants';
import type { IUserProfile } from '@/models/User';
import type { SeedUserDoc } from './types';

type Log = (message: string) => void;

/** Filled-in profile for the demo user so the smart features have something to personalise with. */
export const DEMO_PROFILE: IUserProfile = {
  dietType: 'vegetarian',
  allergens: ['peanuts'],
  intolerances: ['lactose'],
  dislikedIngredients: ['bitter gourd', 'mushroom'],
  cuisinePreferences: ['Indian', 'Italian', 'Mediterranean'],
  healthGoal: 'maintain',
  activityLevel: 'moderate',
  sex: 'female',
  age: 28,
  heightCm: 165,
  weightKg: 58,
  dailyCalorieTarget: 1900,
  macroTargets: { proteinG: 95, carbsG: 240, fatG: 55 },
  weeklyBudget: 2500,
  householdSize: 2,
  cookingSkill: 'intermediate',
};

interface UpsertOpts {
  email: string;
  name: string;
  password: string;
  role: 'user' | 'admin';
  profile?: IUserProfile;
  force: boolean;
  log: Log;
}

async function upsertUser(opts: UpsertOpts): Promise<SeedUserDoc> {
  const email = opts.email.trim().toLowerCase();
  let user = await User.findOne({ email }).setOptions({ sanitizeFilter: true }).select('+password');

  if (!user) {
    user = new User({
      name: opts.name,
      email,
      password: opts.password,
      role: opts.role,
      ...(opts.profile ? { profile: opts.profile } : {}),
    });
    await user.save();
    opts.log(`  created user ${email} (${opts.role})`);
    return user;
  }

  let changed = false;
  if (user.role !== opts.role) {
    user.role = opts.role;
    changed = true;
  }
  if (opts.force) {
    user.name = opts.name;
    user.password = opts.password; // re-hashed by the pre-save hook
    user.tokenVersion = (user.tokenVersion ?? 0) + 1; // invalidate existing sessions
    user.refreshTokenHash = undefined;
    if (opts.profile) user.profile = opts.profile;
    changed = true;
  }
  if (changed) {
    await user.save();
    opts.log(`  updated user ${email} (${opts.role}${opts.force ? ', password reset' : ''})`);
  } else {
    opts.log(`  user ${email} already exists`);
  }
  return user;
}

/** The author of the seeded recipes. Same email as the old backend; the password is random, so it cannot log in. */
export async function ensureSystemUser(log: Log = () => {}): Promise<SeedUserDoc> {
  const existing = await User.findOne({ email: SYSTEM_USER_EMAIL }).setOptions({ sanitizeFilter: true });
  if (existing) return existing;
  const user = new User({
    name: 'SAVORA Recipes',
    email: SYSTEM_USER_EMAIL,
    password: randomBytes(32).toString('hex'),
    role: 'user',
  });
  await user.save();
  log(`  created system user ${SYSTEM_USER_EMAIL}`);
  return user;
}

/** Upserts the admin + demo users (from the SEED_* env vars) and the system user. Idempotent. */
export async function ensureSeedUsers(opts: { force: boolean; log: Log }): Promise<{
  admin: SeedUserDoc | null;
  demo: SeedUserDoc | null;
  system: SeedUserDoc;
}> {
  const { force, log } = opts;
  const env = process.env;

  let admin: SeedUserDoc | null = null;
  if (env.SEED_ADMIN_EMAIL && env.SEED_ADMIN_PASSWORD) {
    admin = await upsertUser({
      email: env.SEED_ADMIN_EMAIL,
      name: 'SAVORA Admin',
      password: env.SEED_ADMIN_PASSWORD,
      role: 'admin',
      force,
      log,
    });
  } else {
    log('  SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set - skipping admin user');
  }

  let demo: SeedUserDoc | null = null;
  if (env.SEED_DEMO_EMAIL && env.SEED_DEMO_PASSWORD) {
    demo = await upsertUser({
      email: env.SEED_DEMO_EMAIL,
      name: 'Demo User',
      password: env.SEED_DEMO_PASSWORD,
      role: 'user',
      profile: DEMO_PROFILE,
      force,
      log,
    });
  } else {
    log('  SEED_DEMO_EMAIL / SEED_DEMO_PASSWORD not set - skipping demo user');
  }

  const system = await ensureSystemUser(log);
  return { admin, demo, system };
}
