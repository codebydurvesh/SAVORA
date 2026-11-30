/** Planner settings form state <-> API shapes (client-safe). */
import type { AllergenId, DietId } from '@/lib/food/types';
import type { UserProfile } from '@/types/user';
import { DEFAULT_FAST_DAYS, defaultTargets, mondayOf, type PlannerDiet, type Priority, type Slot } from './config';
import { localDateString } from './format';
import type { GenerateInput, PlanView } from '../types';

export interface PlannerForm {
  weekStart: string;
  dietType: PlannerDiet;
  /** hard diet filter (profile default; the user may relax it) */
  dietFilter: DietId | 'none';
  budget: number;
  householdSize: number;
  calories: number;
  priority: Priority;
  usePantry: boolean;
  snack: boolean;
  mode: 'optimizer' | 'ai';
  theme: string;
  allergens: AllergenId[];
  dislikes: string[];
  /** 0 = no limit */
  maxCook: number;
  fastDays: number[];
}

export function defaultForm(profile: UserProfile | undefined, today: string = localDateString()): PlannerForm {
  const diet: PlannerDiet = 'Balanced';
  return {
    weekStart: mondayOf(today),
    dietType: diet,
    dietFilter: profile?.dietType ?? 'none',
    budget: profile?.weeklyBudget ?? 3000,
    householdSize: profile?.householdSize ?? 1,
    calories: defaultTargets(profile, diet).calories,
    priority: 'balanced',
    usePantry: true,
    snack: false,
    mode: 'optimizer',
    theme: '',
    allergens: profile?.allergens ?? [],
    dislikes: profile?.dislikedIngredients ?? [],
    maxCook: 0,
    fastDays: DEFAULT_FAST_DAYS,
  };
}

export function formFromPlan(plan: PlanView, profile: UserProfile | undefined): PlannerForm {
  const base = defaultForm(profile);
  const s = plan.settings;
  if (!s) return { ...base, weekStart: plan.weekStart.slice(0, 10), budget: plan.budget.weekly, calories: plan.targets.calories, dietType: (plan.dietType as PlannerDiet) ?? 'Balanced' };
  return {
    weekStart: plan.weekStart.slice(0, 10),
    dietType: (plan.dietType as PlannerDiet) ?? 'Balanced',
    dietFilter: s.constraints.dietType ?? 'none',
    budget: plan.budget.weekly,
    householdSize: s.householdSize,
    calories: plan.targets.calories,
    priority: s.priority,
    usePantry: s.usePantry,
    snack: s.slots.includes('snack'),
    mode: s.mode,
    theme: s.theme ?? '',
    allergens: s.constraints.allergens ?? [],
    dislikes: s.constraints.dislikes ?? [],
    maxCook: s.constraints.maxCookMinutes ?? 0,
    fastDays: s.fastDays.length ? s.fastDays : DEFAULT_FAST_DAYS,
  };
}

export function slotsOf(form: PlannerForm): Slot[] {
  return form.snack ? ['breakfast', 'lunch', 'snack', 'dinner'] : ['breakfast', 'lunch', 'dinner'];
}

export function toGenerateInput(form: PlannerForm, profile: UserProfile | undefined, extra: Partial<GenerateInput> = {}): GenerateInput {
  const targets = defaultTargets({ ...(profile ?? {}), dailyCalorieTarget: form.calories }, form.dietType);
  return {
    weekStart: form.weekStart,
    dietType: form.dietType,
    budget: form.budget,
    householdSize: form.householdSize,
    targets,
    slots: slotsOf(form),
    constraints: {
      dietType: form.dietFilter,
      allergens: form.allergens,
      dislikes: form.dislikes,
      ...(form.maxCook ? { maxCookMinutes: form.maxCook } : {}),
    },
    priority: form.priority,
    usePantry: form.usePantry,
    ...(form.dietType === 'Fasting' ? { fastDays: form.fastDays } : {}),
    mode: form.mode,
    ...(form.mode === 'ai' && form.theme.trim() ? { theme: form.theme.trim() } : {}),
    ...extra,
  };
}
