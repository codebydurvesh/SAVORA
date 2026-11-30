/**
 * Profile validation + helpers shared by the API and the wizard.
 *
 * `PUT /api/dietary/profile` accepts ANY ARCHITECTURE section 5 profile field (F4 writes `dailyCalorieTarget` /
 * `macroTargets` through it), all optional, and is `.strict()`: unknown keys (`role`, `$set`, ...) are a 400.
 * Writes are dotted-path `$set` / `$unset` built from the zod-parsed keys only, so a partial update never wipes the
 * profile sub-document and nothing outside `profile.*` can be touched.
 */
import { z } from 'zod';
import { ALLERGEN_IDS, DIET_IDS } from '@/lib/food/types';
import type { ProfileDTO } from '../types';

const ACTIVITY = ['sedentary', 'light', 'moderate', 'active', 'very_active'] as const;
const GOALS = ['lose', 'maintain', 'gain', 'muscle'] as const;
const SKILLS = ['beginner', 'intermediate', 'advanced'] as const;
const SEXES = ['male', 'female', 'other'] as const;

const CONTROL = /[\u0000-\u001f\u007f]/g;
const word = z
  .string()
  .transform((s) => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Required').max(40, 'Max 40 characters'));

/** trims, caps at 30 entries, de-duplicates case-insensitively (first spelling wins) */
const list = z.array(word).max(30, 'At most 30 entries').transform((arr) => {
  const seen = new Set<string>();
  return arr.filter((x) => {
    const k = x.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
});

export const ProfilePatchSchema = z
  .object({
    dietType: z.enum(['none', ...DIET_IDS] as const),
    allergens: z.array(z.enum(ALLERGEN_IDS)).max(14).transform((a) => Array.from(new Set(a))),
    intolerances: list,
    dislikedIngredients: list,
    cuisinePreferences: list,
    healthGoal: z.enum(GOALS),
    activityLevel: z.enum(ACTIVITY),
    sex: z.enum(SEXES).nullable(),
    age: z.number().int().min(1).max(120).nullable(),
    heightCm: z.number().min(50).max(260).nullable(),
    weightKg: z.number().min(10).max(500).nullable(),
    dailyCalorieTarget: z.number().min(800).max(6000).nullable(),
    macroTargets: z
      .object({ proteinG: z.number().min(0).max(1000), carbsG: z.number().min(0).max(1500), fatG: z.number().min(0).max(1000) })
      .strict()
      .nullable(),
    weeklyBudget: z.number().min(0).max(100000).nullable(),
    householdSize: z.number().int().min(1).max(30),
    cookingSkill: z.enum(SKILLS),
  })
  .partial()
  .strict();

export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

export const DEFAULT_PROFILE: ProfileDTO = {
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

/** Fill defaults for legacy users that have no (or a partial) profile sub-document. Never returns undefined keys. */
export function withProfileDefaults(raw?: Partial<ProfileDTO> | null): ProfileDTO {
  const out: Record<string, unknown> = { ...DEFAULT_PROFILE };
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out as unknown as ProfileDTO;
}

/** A profile the user never touched: no diet, no allergens / intolerances / dislikes / cuisines, no budget. */
export function isPristine(p: Partial<ProfileDTO> | null | undefined): boolean {
  if (!p) return true;
  return (
    (!p.dietType || p.dietType === 'none') &&
    !(p.allergens?.length ?? 0) &&
    !(p.intolerances?.length ?? 0) &&
    !(p.dislikedIngredients?.length ?? 0) &&
    !(p.cuisinePreferences?.length ?? 0) &&
    p.weeklyBudget == null &&
    (p.householdSize ?? 1) === 1
  );
}

/** True when the profile carries at least one SAFETY constraint (diet, allergen, intolerance or dislike). */
export function hasConstraints(p: Partial<ProfileDTO> | null | undefined): boolean {
  if (!p) return false;
  return (!!p.dietType && p.dietType !== 'none') || !!p.allergens?.length || !!p.intolerances?.length || !!p.dislikedIngredients?.length;
}

/** Dotted-path Mongo update for a validated patch: `null` unsets, everything else is `$set`. Keys come from zod only. */
export function toMongoUpdate(patch: ProfilePatch): { $set?: Record<string, unknown>; $unset?: Record<string, ''> } {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ''> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) $unset[`profile.${key}`] = '';
    else $set[`profile.${key}`] = value;
  }
  return {
    ...(Object.keys($set).length ? { $set } : {}),
    ...(Object.keys($unset).length ? { $unset } : {}),
  };
}

/** Keys whose value differs between two profiles (the wizard only sends these). */
export function diffProfile(base: ProfileDTO, draft: ProfileDTO): ProfilePatch {
  const out: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(base), ...Object.keys(draft)]) as Set<keyof ProfileDTO>;
  for (const k of keys) {
    const a = base[k];
    const b = draft[k];
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    out[k] = b === undefined ? null : b;
  }
  return out as ProfilePatch;
}

/** Apply a validated patch to a profile in memory (what-if checks): `null` removes an optional field. */
export function applyPatch(base: ProfileDTO, patch: ProfilePatch): ProfileDTO {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as unknown as ProfileDTO;
}
