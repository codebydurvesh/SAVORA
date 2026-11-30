/**
 * Personal calculator - pure, catalogue-free, O(1) (projection O(weeks)).
 *
 *  BMR  Mifflin-St Jeor          10w + 6.25h - 5a + (male +5 | female -161 | other -78)
 *       Harris-Benedict (revised, Roza & Shizgal 1984)
 *            male 88.362 + 13.397w + 4.799h - 5.677a | female 447.593 + 9.247w + 3.098h - 4.330a | other = mean
 *       Katch-McArdle            370 + 21.6 x lean body mass (needs body-fat %)
 *  TDEE = BMR x activity (1.2 / 1.375 / 1.55 / 1.725 / 1.9)
 *  target = TDEE + goal delta (rate-based: kg/week x 7700 / 7, else -20 % / 0 / +10 % / +8 % of TDEE), with a deficit
 *           cap (25 % of TDEE) and sex-based calorie floors (+ warnings)
 *  macros = protein g/kg by goal (clamped 0.8 g/kg .. 35 % kcal), fat share by goal (>= 0.6 g/kg), carbs = remainder
 *           (>= 50 g), keto / low-carb / high-protein diet tilts
 *  BMI    WHO or Asian-Pacific (India) cut-offs, healthy-weight range, water target
 */
import type { ActivityLevel, BmiCategory, CalcInputs, CalcResult, Goal, WeightPoint } from '../types';
import { FIBRE_G_PER_1000_KCAL, FREE_SUGAR_MAX_SHARE, WHO_SODIUM_LIMIT_MG } from '../data/daily-values';

export const ACTIVITY_MULTIPLIER: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

const KCAL_PER_KG = 7700;
const WATER_ADD_ML: Record<ActivityLevel, number> = { sedentary: 0, light: 250, moderate: 500, active: 750, very_active: 1000 };
const CALORIE_FLOOR = { female: 1200, male: 1500, other: 1350 } as const;
const PROTEIN_G_PER_KG: Record<Goal, number> = { lose: 2.0, maintain: 1.4, gain: 1.6, muscle: 2.0 };
const FAT_SHARE: Record<Goal, number> = { lose: 0.28, maintain: 0.3, gain: 0.27, muscle: 0.25 };
const GOAL_PCT: Record<Goal, number> = { lose: -0.2, maintain: 0, gain: 0.1, muscle: 0.08 };

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------------------------------------ BMR

export function bmrMifflin(sex: CalcInputs['sex'], age: number, heightCm: number, weightKg: number): number {
  const s = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + s;
}

export function bmrHarrisBenedict(sex: CalcInputs['sex'], age: number, heightCm: number, weightKg: number): number {
  const male = 88.362 + 13.397 * weightKg + 4.799 * heightCm - 5.677 * age;
  const female = 447.593 + 9.247 * weightKg + 3.098 * heightCm - 4.33 * age;
  return sex === 'male' ? male : sex === 'female' ? female : (male + female) / 2;
}

export function bmrKatchMcArdle(weightKg: number, bodyFatPct: number): number {
  return 370 + 21.6 * weightKg * (1 - bodyFatPct / 100);
}

// ------------------------------------------------------------------------------------------------ BMI

export function bmiCategory(bmi: number, population: 'who' | 'asian'): { category: BmiCategory; label: string } {
  if (bmi < 18.5) return { category: 'underweight', label: 'Underweight' };
  if (population === 'asian') {
    if (bmi < 23) return { category: 'normal', label: 'Healthy weight' };
    if (bmi < 25) return { category: 'overweight', label: 'Overweight (at risk)' };
    return { category: 'obese', label: bmi < 30 ? 'Obese (class I)' : 'Obese (class II)' };
  }
  if (bmi < 25) return { category: 'normal', label: 'Healthy weight' };
  if (bmi < 30) return { category: 'overweight', label: 'Overweight' };
  if (bmi < 35) return { category: 'obese', label: 'Obese (class I)' };
  return { category: 'obese', label: bmi < 40 ? 'Obese (class II)' : 'Obese (class III)' };
}

// ------------------------------------------------------------------------------------------------ macros

function splitMacros(
  kcal: number,
  weightKg: number,
  goal: Goal,
  dietType: CalcInputs['dietType']
): { proteinG: number; carbsG: number; fatG: number } {
  if (dietType === 'keto') {
    const p = (kcal * 0.25) / 4;
    const f = (kcal * 0.7) / 9;
    const c = (kcal * 0.05) / 4;
    return { proteinG: Math.round(p), carbsG: Math.round(c), fatG: Math.round(f) };
  }
  const gkg = PROTEIN_G_PER_KG[goal] + (dietType === 'high_protein' ? 0.4 : 0);
  let protein = Math.min(Math.max(gkg * weightKg, 0.8 * weightKg), (0.35 * kcal) / 4);
  const fatFloor = 0.6 * weightKg;
  let fat = Math.max((FAT_SHARE[goal] * kcal) / 9, fatFloor);
  let carbs = (kcal - 4 * protein - 9 * fat) / 4;

  if (dietType === 'low_carb' && carbs > (0.25 * kcal) / 4) {
    carbs = (0.25 * kcal) / 4;
    fat = (kcal - 4 * protein - 4 * carbs) / 9;
  }
  if (carbs < 50) {
    // take the shortfall from fat (down to its floor), then from protein (down to 0.8 g/kg)
    let need = (50 - carbs) * 4;
    carbs = 50;
    const fatCut = Math.min(need / 9, Math.max(0, fat - fatFloor));
    fat -= fatCut;
    need -= fatCut * 9;
    if (need > 0) protein = Math.max(0.8 * weightKg, protein - need / 4);
  }
  let p = Math.round(protein);
  let f = Math.round(fat);
  let c = Math.round(carbs);
  // reconcile rounding drift so 4p + 4c + 9f stays within +-4 kcal of the target
  const drift = kcal - (4 * p + 4 * c + 9 * f);
  if (Math.abs(drift) > 4) c = Math.max(0, c + Math.round(drift / 4));
  p = Math.max(0, p);
  f = Math.max(0, f);
  return { proteinG: p, carbsG: c, fatG: f };
}

// ------------------------------------------------------------------------------------------------ main

export function calculateTargets(input: CalcInputs): CalcResult {
  const { sex, age, heightCm, weightKg, activityLevel, goal } = input;
  const population = input.population ?? 'asian';
  const warnings: string[] = [];

  const mifflin = bmrMifflin(sex, age, heightCm, weightKg);
  const harris = bmrHarrisBenedict(sex, age, heightCm, weightKg);
  const katch = input.bodyFatPct ? bmrKatchMcArdle(weightKg, input.bodyFatPct) : null;

  let method: CalcResult['bmr']['method'] = input.bmrMethod ?? 'mifflin';
  if (method === 'katch' && katch === null) {
    method = 'mifflin';
    warnings.push('Katch-McArdle needs your body-fat percentage - used Mifflin-St Jeor instead.');
  }
  const available = [mifflin, harris, ...(katch !== null ? [katch] : [])];
  const used =
    method === 'harris' ? harris : method === 'katch' ? (katch as number) : method === 'average' ? available.reduce((a, b) => a + b, 0) / available.length : mifflin;

  const mult = ACTIVITY_MULTIPLIER[activityLevel];
  const tdee = used * mult;
  const activityTdee = Object.fromEntries(
    (Object.keys(ACTIVITY_MULTIPLIER) as ActivityLevel[]).map((a) => [a, Math.round(used * ACTIVITY_MULTIPLIER[a])])
  ) as Record<ActivityLevel, number>;

  // goal delta
  const sign = goal === 'lose' ? -1 : goal === 'maintain' ? 0 : 1;
  let delta = input.rateKgPerWeek !== undefined && goal !== 'maintain' ? (sign * input.rateKgPerWeek * KCAL_PER_KG) / 7 : GOAL_PCT[goal] * tdee;
  if (delta < -0.25 * tdee) {
    delta = -0.25 * tdee;
    warnings.push('Deficit capped at 25% of your maintenance calories to protect muscle and energy.');
  }
  let target = tdee + delta;
  const floor = CALORIE_FLOOR[sex];
  if (target < floor) {
    target = floor;
    delta = floor - tdee;
    warnings.push(`Target raised to the ${floor} kcal minimum - eating less than this should only be done under professional supervision.`);
  }
  if (age < 18) warnings.push('These equations are not validated for under-18s - treat the numbers as a rough guide.');
  if (goal === 'lose' && target >= tdee) warnings.push('Your maintenance calories are already at the minimum - a deficit is not possible without going below it.');
  target = Math.round(target);

  const m = splitMacros(target, weightKg, goal, input.dietType);
  const macroKcal = 4 * m.proteinG + 4 * m.carbsG + 9 * m.fatG || 1;

  const h = heightCm / 100;
  const bmiValue = weightKg / (h * h);
  const cat = bmiCategory(bmiValue, population);
  const hi = (population === 'asian' ? 22.9 : 24.9) * h * h;
  const lo = 18.5 * h * h;

  const waterMl = Math.min(4500, Math.max(1500, Math.round((35 * weightKg + WATER_ADD_ML[activityLevel]) / 50) * 50));

  return {
    bmr: { mifflin: r1(mifflin), harris: r1(harris), katch: katch === null ? null : r1(katch), used: r1(used), method },
    tdee: Math.round(tdee),
    activityTdee,
    goal: { goal, deltaKcal: Math.round(target - tdee), rateKgPerWeek: r2(((target - tdee) * 7) / KCAL_PER_KG) },
    calorieTarget: target,
    macros: {
      ...m,
      proteinPct: Math.round((4 * m.proteinG * 100) / macroKcal),
      carbsPct: Math.round((4 * m.carbsG * 100) / macroKcal),
      fatPct: Math.round((9 * m.fatG * 100) / macroKcal),
    },
    fibreG: Math.round((FIBRE_G_PER_1000_KCAL * target) / 1000),
    sodiumLimitMg: WHO_SODIUM_LIMIT_MG,
    sugarLimitG: Math.round((FREE_SUGAR_MAX_SHARE * target) / 4),
    bmi: { value: r1(bmiValue), category: cat.category, label: cat.label, population },
    healthyRangeKg: [r1(lo), r1(hi)],
    waterMl,
    waterGlasses: Math.round(waterMl / 250),
    warnings,
  };
}

/**
 * Weekly energy-balance simulation: each week the BMR (Mifflin) is recomputed from the new weight, so the gap
 * between intake and expenditure shrinks and the curve flattens (asymptotic, never crosses the target weight).
 * `intake` defaults to the calorie target from `calculateTargets`.
 */
export function projectWeight(input: CalcInputs, intake?: number, weeks = 12): WeightPoint[] {
  const horizon = Math.max(1, Math.min(52, Math.round(weeks)));
  const kcal = intake ?? calculateTargets(input).calorieTarget;
  let w = input.weightKg;
  const out: WeightPoint[] = [{ week: 0, weightKg: r1(w) }];
  const goalW = input.targetWeightKg;
  for (let week = 1; week <= horizon; week++) {
    const tdee = bmrMifflin(input.sex, input.age, input.heightCm, w) * ACTIVITY_MULTIPLIER[input.activityLevel];
    w += ((kcal - tdee) * 7) / KCAL_PER_KG;
    if (goalW !== undefined && ((kcal < tdee && w < goalW) || (kcal > tdee && w > goalW))) w = goalW;
    out.push({ week, weightKg: r1(w) });
    if (goalW !== undefined && w === goalW) break;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ units

export const lbToKg = (lb: number) => lb * 0.45359237;
export const kgToLb = (kg: number) => kg / 0.45359237;
export const ftInToCm = (ft: number, inch: number) => (ft * 12 + inch) * 2.54;
export const cmToFtIn = (cm: number): { ft: number; inch: number } => {
  const totalIn = cm / 2.54;
  let ft = Math.floor(totalIn / 12);
  let inch = Math.round(totalIn - ft * 12);
  if (inch === 12) {
    ft += 1;
    inch = 0;
  }
  return { ft, inch };
};
