import { apiHandler, parseBody } from '@/lib/api';
import { calculateTargets } from '@/features/nutrition/lib/calculator';
import { targetsPut } from '@/features/nutrition/lib/schemas';
import type { CalcInputs, TargetsResponse } from '@/features/nutrition/types';
import { User } from '@/models/User';

export const runtime = 'nodejs';

/** GET /api/nutrition/targets - saved targets, the stored body stats and a suggestion computed from them. */
export const GET = apiHandler(
  async (_req, { user }): Promise<TargetsResponse> => {
    const u = await User.findById(user!.id).select('profile').lean();
    const p = u?.profile;
    const complete = p?.sex && p.age && p.heightCm && p.weightKg;
    const suggestion = complete
      ? calculateTargets({
          sex: p.sex!,
          age: p.age!,
          heightCm: p.heightCm!,
          weightKg: p.weightKg!,
          activityLevel: p.activityLevel ?? 'moderate',
          goal: p.healthGoal ?? 'maintain',
          dietType: p.dietType,
        } as CalcInputs)
      : null;
    return {
      dailyCalorieTarget: p?.dailyCalorieTarget,
      macroTargets: p?.macroTargets ? { proteinG: p.macroTargets.proteinG, carbsG: p.macroTargets.carbsG, fatG: p.macroTargets.fatG } : undefined,
      biometrics: {
        sex: p?.sex,
        age: p?.age,
        heightCm: p?.heightCm,
        weightKg: p?.weightKg,
        activityLevel: p?.activityLevel,
        healthGoal: p?.healthGoal,
        dietType: p?.dietType,
      },
      suggestion,
    };
  },
  { auth: 'required', rateLimit: { key: 'nutrition:targets', limit: 60, windowSec: 60 } }
);

/**
 * PUT /api/nutrition/targets - save the daily calorie / macro targets.
 * `calculate` mode recomputes everything server-side from the inputs (client numbers are never trusted).
 * Writes ONLY dotted `$set` paths of `profile.*` (never replaces the profile object).
 */
export const PUT = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, targetsPut);
    const set: Record<string, unknown> = {};
    let result: ReturnType<typeof calculateTargets> | undefined;
    let calories: number;
    let macros: { proteinG: number; carbsG: number; fatG: number };

    if (body.mode === 'calculate') {
      result = calculateTargets(body.inputs);
      calories = result.calorieTarget;
      macros = { proteinG: result.macros.proteinG, carbsG: result.macros.carbsG, fatG: result.macros.fatG };
      if (body.saveBiometrics) {
        set['profile.sex'] = body.inputs.sex;
        set['profile.age'] = Math.round(body.inputs.age);
        set['profile.heightCm'] = body.inputs.heightCm;
        set['profile.weightKg'] = body.inputs.weightKg;
        set['profile.activityLevel'] = body.inputs.activityLevel;
        set['profile.healthGoal'] = body.inputs.goal;
      }
    } else {
      calories = Math.round(body.dailyCalorieTarget);
      macros = { proteinG: Math.round(body.macroTargets.proteinG), carbsG: Math.round(body.macroTargets.carbsG), fatG: Math.round(body.macroTargets.fatG) };
    }
    set['profile.dailyCalorieTarget'] = calories;
    set['profile.macroTargets'] = macros;

    await User.updateOne({ _id: user!.id }, { $set: set });
    return { dailyCalorieTarget: calories, macroTargets: macros, result };
  },
  { auth: 'required', rateLimit: { key: 'nutrition:targets', limit: 30, windowSec: 60 } }
);
