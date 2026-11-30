import { DEFAULT_TARGETS } from '../data/daily-values';
import type { Targets } from '../types';

/** Saved profile targets -> `Targets`; falls back to the defaults (flagged `isDefault`) when none were saved. Pure. */
export function toTargets(
  profile: { dailyCalorieTarget?: number; macroTargets?: { proteinG?: number; carbsG?: number; fatG?: number } } | undefined
): Targets {
  const cal = profile?.dailyCalorieTarget;
  const m = profile?.macroTargets;
  if (cal && cal > 0) {
    return {
      calories: cal,
      proteinG: m?.proteinG ?? Math.round((cal * 0.2) / 4),
      carbsG: m?.carbsG ?? Math.round((cal * 0.5) / 4),
      fatG: m?.fatG ?? Math.round((cal * 0.3) / 9),
      isDefault: false,
    };
  }
  return { ...DEFAULT_TARGETS, isDefault: true };
}
