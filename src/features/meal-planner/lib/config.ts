/**
 * Meal planner - constants, diet presets, objective weights, PRNG, target maths.
 * Client-safe: no mongoose / node imports (the UI imports this file too).
 */
import type { UserProfile } from '@/types/user';

// ---------------------------------------------------------------------------------------------------------
// Slots & days
// ---------------------------------------------------------------------------------------------------------

/** Chronological order inside a day (the optimiser walks plans in this order). */
export const SLOT_ORDER = ['breakfast', 'lunch', 'snack', 'dinner'] as const;
export type Slot = (typeof SLOT_ORDER)[number];
export const SLOT_LABEL: Record<Slot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', snack: 'Snack', dinner: 'Dinner' };
export const DEFAULT_SLOTS: Slot[] = ['breakfast', 'lunch', 'dinner'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Per-person portion multipliers the optimiser may pick (index into this array = decision variable). */
export const PORTIONS = [0.5, 0.75, 1, 1.25, 1.5] as const;
export const PORTION_ONE = 2;

// ---------------------------------------------------------------------------------------------------------
// Diet modes (the 5 types of the original page)
// ---------------------------------------------------------------------------------------------------------

export const PLANNER_DIET_IDS = ['Balanced', 'Keto', 'Vegan', 'Intermittent', 'Fasting'] as const;
export type PlannerDiet = (typeof PLANNER_DIET_IDS)[number];

export const PLANNER_DIETS: { id: PlannerDiet; name: string; description: string }[] = [
  { id: 'Balanced', name: 'Balanced', description: 'Well-rounded nutrition' },
  { id: 'Keto', name: 'Keto', description: 'Low carb, high fat' },
  { id: 'Vegan', name: 'Vegan', description: 'Plant-based only' },
  { id: 'Intermittent', name: 'Intermittent', description: '16:8 fasting pattern' },
  { id: 'Fasting', name: 'Fasting', description: '5:2 - two light fasting days' },
];

export const FASTING_MIN_KCAL = 500;
export const FAST_DAY_FACTOR = 0.25;
export const DEFAULT_FAST_DAYS = [1, 4];
export const FASTING_WINDOW_TITLE = 'Fasting window - water, black coffee';
export const FAST_DAY_TITLE = 'Water / herbal tea';

const BASE_SHARE: Record<Slot, number> = { breakfast: 0.25, lunch: 0.35, snack: 0.1, dinner: 0.3 };
const IF_SHARE: Record<Slot, number> = { breakfast: 0, lunch: 0.4, snack: 0.1, dinner: 0.5 };

export interface Layout {
  /** active (recipe-bearing) slots per day, chronological */
  daySlots: Slot[][];
  /** kcal share of each active slot of the day (sums to 1) */
  dayShares: Record<Slot, number>[];
  /** target multiplier per day (fasting days < 1) */
  dayFactor: number[];
  fasting: boolean[];
  /** non-recipe placeholder meals ("fasting window") per day */
  placeholders: { slot: Slot; title: string }[][];
}

/**
 * Decides which slots carry a recipe on which day, how calories are shared between them, and which days are
 * fasting days. `extraSlots[d]` lets locked meals keep a slot the diet mode would normally drop.
 */
export function layoutFor(
  diet: PlannerDiet,
  slots: Slot[],
  fastDays: number[],
  calories: number,
  extraSlots: Slot[][] = []
): Layout {
  const chosen = SLOT_ORDER.filter((s) => slots.includes(s));
  const daySlots: Slot[][] = [];
  const dayShares: Record<Slot, number>[] = [];
  const dayFactor: number[] = [];
  const fasting: boolean[] = [];
  const placeholders: { slot: Slot; title: string }[][] = [];

  for (let d = 0; d < 7; d++) {
    const isFast = diet === 'Fasting' && fastDays.includes(d);
    let active: Slot[];
    const ph: { slot: Slot; title: string }[] = [];
    if (isFast) {
      active = chosen.includes('dinner') ? ['dinner'] : chosen.slice(-1);
      for (const s of chosen) if (!active.includes(s)) ph.push({ slot: s, title: FAST_DAY_TITLE });
    } else if (diet === 'Intermittent') {
      active = chosen.filter((s) => s !== 'breakfast');
      if (chosen.includes('breakfast')) ph.push({ slot: 'breakfast', title: FASTING_WINDOW_TITLE });
    } else {
      active = [...chosen];
    }
    for (const extra of extraSlots[d] ?? []) if (!active.includes(extra)) active.push(extra);
    active = SLOT_ORDER.filter((s) => active.includes(s));
    const phFiltered = ph.filter((p) => !active.includes(p.slot));

    const base = diet === 'Intermittent' ? IF_SHARE : BASE_SHARE;
    let total = 0;
    for (const s of active) total += base[s] || BASE_SHARE[s];
    const shares = { breakfast: 0, lunch: 0, snack: 0, dinner: 0 } as Record<Slot, number>;
    for (const s of active) shares[s] = (base[s] || BASE_SHARE[s]) / total;

    daySlots.push(active);
    dayShares.push(shares);
    fasting.push(isFast);
    dayFactor.push(isFast ? Math.max(FAST_DAY_FACTOR, FASTING_MIN_KCAL / Math.max(calories, 1)) : 1);
    placeholders.push(phFiltered);
  }
  return { daySlots, dayShares, dayFactor, fasting, placeholders };
}

// ---------------------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------------------

export interface Targets {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

const ACTIVITY: Record<string, number> = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 };
const GOAL: Record<string, number> = { lose: 0.85, maintain: 1, gain: 1.1, muscle: 1.1 };
const SPLIT: Record<PlannerDiet, [number, number, number]> = {
  Balanced: [0.18, 0.52, 0.3],
  Keto: [0.22, 0.1, 0.68],
  Vegan: [0.15, 0.55, 0.3],
  Intermittent: [0.2, 0.5, 0.3],
  Fasting: [0.18, 0.52, 0.3],
};

export function macrosFromCalories(calories: number, diet: PlannerDiet): Omit<Targets, 'calories'> {
  const [p, c, f] = SPLIT[diet];
  return { protein: Math.round((calories * p) / 4), carbs: Math.round((calories * c) / 4), fat: Math.round((calories * f) / 9) };
}

/**
 * Per-person daily targets. F4 is the authority for `profile.dailyCalorieTarget` / `macroTargets` (read as
 * written); the Mifflin-St Jeor fallback is only used when the profile has no calorie target.
 */
export function defaultTargets(profile: Partial<UserProfile> | null | undefined, diet: PlannerDiet): Targets {
  const p = profile ?? {};
  let calories = Number(p.dailyCalorieTarget);
  if (!Number.isFinite(calories) || calories <= 0) {
    const { weightKg: w, heightCm: h, age: a } = p;
    if (w && h && a) {
      const base = 10 * w + 6.25 * h - 5 * a;
      const bmr = base + (p.sex === 'male' ? 5 : p.sex === 'female' ? -161 : -78);
      calories = Math.round((bmr * (ACTIVITY[p.activityLevel ?? 'moderate'] ?? 1.55) * (GOAL[p.healthGoal ?? 'maintain'] ?? 1)) / 10) * 10;
    } else calories = 2000;
  }
  calories = Math.min(5000, Math.max(800, Math.round(calories)));
  const mt = p.macroTargets;
  if (mt && diet !== 'Keto' && mt.proteinG > 0 && mt.carbsG > 0 && mt.fatG > 0) {
    return { calories, protein: Math.round(mt.proteinG), carbs: Math.round(mt.carbsG), fat: Math.round(mt.fatG) };
  }
  return { calories, ...macrosFromCalories(calories, diet) };
}

// ---------------------------------------------------------------------------------------------------------
// Objective weights
// ---------------------------------------------------------------------------------------------------------

export type Priority = 'savings' | 'balanced' | 'nutrition';
export interface Weights {
  /** nutrition deviation */ N: number;
  /** budget overrun */ B: number;
  /** cost pressure */ C: number;
  /** variety */ V: number;
  /** ingredient overlap (bonus) */ O: number;
  /** pantry usage (bonus) */ P: number;
  /** portion / slot-affinity deviation */ D: number;
  /** AI anchoring */ A: number;
}
export const WEIGHTS: Record<Priority, Weights> = {
  balanced: { N: 16, B: 30, C: 0.6, V: 3, O: 1, P: 2, D: 0.6, A: 2.5 },
  savings: { N: 9, B: 60, C: 4, V: 2, O: 2.5, P: 3, D: 0.8, A: 2.5 },
  nutrition: { N: 26, B: 20, C: 0.2, V: 3, O: 0.8, P: 1.5, D: 0.5, A: 2.5 },
};

export const STAPLE_CATEGORIES = new Set(['spice_herb', 'oil_fat', 'condiment', 'sweetener']);

// ---------------------------------------------------------------------------------------------------------
// Seeded PRNG (mulberry32) + string hash (FNV-1a)
// ---------------------------------------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(...parts: Array<string | number>): number {
  let h = 0x811c9dc5;
  for (const ch of parts.join('|')) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// ---------------------------------------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------------------------------------

export const CHART_COLORS = {
  protein: '#5c7f5c',
  carbs: '#c9b18a',
  fat: '#a98e6d',
  fibre: '#a8bfa8',
  target: '#735c46',
  amber: '#d97706',
  red: '#b91c1c',
  green: '#476647',
  grid: '#e6ddd0',
  slots: { breakfast: '#d9c7a8', lunch: '#7d9c7d', snack: '#bfa88a', dinner: '#476647' } as Record<Slot, string>,
  groups: ['#5c7f5c', '#a98e6d', '#c9b18a', '#7d9c7d', '#735c46', '#d9c7a8', '#bfa88a'],
};

/** Food category -> cost-pie group. */
export const COST_GROUPS: Record<string, string> = {
  vegetable: 'Produce',
  fruit: 'Produce',
  meat: 'Protein',
  poultry: 'Protein',
  seafood: 'Protein',
  egg: 'Protein',
  legume: 'Protein',
  dairy: 'Dairy',
  grain: 'Grains & bakery',
  bakery: 'Grains & bakery',
  oil_fat: 'Oils, spices & condiments',
  spice_herb: 'Oils, spices & condiments',
  condiment: 'Oils, spices & condiments',
  sweetener: 'Oils, spices & condiments',
  nut_seed: 'Nuts & seeds',
};
export const COST_GROUP_ORDER = ['Produce', 'Protein', 'Dairy', 'Grains & bakery', 'Oils, spices & condiments', 'Nuts & seeds', 'Other'];

export const MAX_PLANS_PER_USER = 40;

/** Monday (as `YYYY-MM-DD`) of the week containing the given calendar date. */
export function mondayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date in India (UTC+5:30), used by the seed only. */
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
