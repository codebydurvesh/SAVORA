/**
 * Meal planner server orchestration: loads recipes / pantry / profile, runs the optimiser (or the AI planner +
 * optimiser), persists plans and builds API views. Route handlers stay thin and call into here.
 */
import { Types, type HydratedDocument } from 'mongoose';
import { ApiError, isValidObjectId } from '@/lib/api';
import { AiUnavailableError, isAiConfigured, scorePromptInjection } from '@/lib/ai';
import { logSecurityEvent } from '@/lib/security/audit';
import type { Nutrients } from '@/lib/food';
import { MealPlan, type IMealPlan, type IPlanDay, type IPlannedMeal, type IPlanSettings } from '@/models/MealPlan';
import { PantryItem } from '@/models/PantryItem';
import { Recipe } from '@/models/Recipe';
import { User, type IUserProfile } from '@/models/User';
import {
  DEFAULT_FAST_DAYS,
  DEFAULT_SLOTS,
  MAX_PLANS_PER_USER,
  PORTIONS,
  SLOT_ORDER,
  SLOT_LABEL,
  defaultTargets,
  hashSeed,
  istToday,
  mondayOf,
  type PlannerDiet,
  type Slot,
  type Targets,
} from './config';
import { analyzePlan, recipeIdOf, recomputeDays, type DayLike } from './analysis';
import { AiPlanRejected, proposeWithAi, type AiProposal } from './aiPlanner';
import { alternatives, feasibility as computeFeasibility, optimize, type OptimizeResult } from './optimizer';
import { buildBatches, toPlannerRecipe, type LeanRecipe, type PantryBatch, type PantryRow } from './pool';
import type { GenerateBody, ReoptimizeBody } from './schemas';
import { prepareProblem, type FixedMeal, type Prepared } from './setup';
import type {
  Alternative,
  Constraints,
  Feasibility,
  GenerateMeta,
  GenerateResult,
  MealView,
  PlanSummary,
  PlanView,
  PlannerRecipe,
  RecipeLite,
} from '../types';

export type PlanObj = Omit<IMealPlan, '_id' | 'createdAt' | 'updatedAt'> & { _id?: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
export type PlanDoc = HydratedDocument<IMealPlan>;

const DAY_MS = 86_400_000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const ZERO_N: Nutrients = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };

// ---------------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------------

const RECIPE_FIELDS =
  'title image.url category cuisine prepTime cookTime difficulty servings dietType dietTags allergens nutrition.perServing nutrition.coverage estimatedCost.perServing ingredients.name ingredients.foodId ingredients.grams';

let poolCache: { at: number; recipes: PlannerRecipe[] } | null = null;
const POOL_TTL_MS = 30_000;

/** Every enriched recipe the optimiser may use (cached 30 s outside tests; capped at 600 recipes). */
export async function loadPool(): Promise<PlannerRecipe[]> {
  const useCache = process.env.NODE_ENV === 'production';
  if (useCache && poolCache && Date.now() - poolCache.at < POOL_TTL_MS) return poolCache.recipes;
  const docs = await Recipe.find({ 'nutrition.coverage': { $gte: 0.6 }, 'estimatedCost.perServing': { $gt: 0 } })
    .select(RECIPE_FIELDS)
    .sort({ _id: 1 })
    .limit(600)
    .lean<LeanRecipe[]>();
  const recipes = docs.map((d) => toPlannerRecipe(d, true)).filter((x): x is PlannerRecipe => x !== null);
  if (useCache) poolCache = { at: Date.now(), recipes };
  return recipes;
}

export function clearPoolCache(): void {
  poolCache = null;
}

/** Recipes by id, leniently converted (hand-picked recipes may lack nutrition data). */
export async function loadRecipesByIds(ids: string[]): Promise<Map<string, PlannerRecipe>> {
  const valid = [...new Set(ids)].filter(isValidObjectId);
  const out = new Map<string, PlannerRecipe>();
  if (!valid.length) return out;
  const docs = await Recipe.find({ _id: { $in: valid } }).select(RECIPE_FIELDS).lean<LeanRecipe[]>();
  for (const d of docs) {
    const r = toPlannerRecipe(d, false);
    if (r) out.set(r.id, r);
  }
  return out;
}

export async function loadPantryRows(userId: string): Promise<PantryRow[]> {
  const rows = await PantryItem.find({ user: userId, status: 'active' }).select('name foodId quantity unit unitGrams expiresAt status').lean<PantryRow[]>();
  return rows ?? [];
}

async function loadBatches(userId: string, usePantry: boolean, weekStartMs: number): Promise<PantryBatch[]> {
  if (!usePantry) return [];
  return buildBatches(await loadPantryRows(userId), weekStartMs);
}

async function loadProfile(userId: string): Promise<Partial<IUserProfile>> {
  const u = await User.findById(userId).select('profile').lean<{ profile?: Partial<IUserProfile> } | null>();
  return u?.profile ?? {};
}

export function liteOf(r: PlannerRecipe): RecipeLite {
  return {
    _id: r.id,
    title: r.title,
    image: r.image ? { url: r.image } : null,
    category: r.category,
    cuisine: r.cuisine,
    minutes: r.minutes,
    servings: r.servings,
    dietTags: r.dietTags,
    allergens: r.allergens,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------

export interface Resolved {
  name: string;
  weekStartStr: string;
  weekStart: Date;
  diet: PlannerDiet;
  budget: number;
  household: number;
  targets: Targets;
  slots: Slot[];
  priority: 'savings' | 'balanced' | 'nutrition';
  usePantry: boolean;
  fastDays: number[];
  mode: 'optimizer' | 'ai';
  theme?: string;
  constraints: Constraints;
  skill: string;
}

export function resolveSettings(body: GenerateBody, profile: Partial<IUserProfile>): Resolved {
  const weekStartStr = mondayOf(body.weekStart ?? istToday());
  const diet = body.dietType;
  const household = body.householdSize ?? profile.householdSize ?? 1;
  const budget = body.budget ?? profile.weeklyBudget ?? 3000;
  const slots = SLOT_ORDER.filter((s) => (body.slots ?? DEFAULT_SLOTS).includes(s));
  return {
    name: body.name?.trim() || `${diet} week of ${new Date(`${weekStartStr}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`,
    weekStartStr,
    weekStart: new Date(`${weekStartStr}T00:00:00Z`),
    diet,
    budget,
    household,
    targets: body.targets ?? defaultTargets(profile, diet),
    slots: slots.length ? slots : DEFAULT_SLOTS,
    priority: body.priority,
    usePantry: body.usePantry,
    fastDays: diet === 'Fasting' ? (body.fastDays ?? DEFAULT_FAST_DAYS).slice(0, 2) : [],
    mode: body.mode,
    theme: body.theme,
    constraints: {
      dietType: body.constraints?.dietType ?? profile.dietType ?? 'none',
      allergens: body.constraints?.allergens ?? profile.allergens ?? [],
      dislikes: body.constraints?.dislikes ?? profile.dislikedIngredients ?? [],
      maxCookMinutes: body.constraints?.maxCookMinutes,
    },
    skill: profile.cookingSkill ?? 'intermediate',
  };
}

const settingsOf = (r: Resolved): IPlanSettings => ({
  householdSize: r.household,
  slots: r.slots,
  priority: r.priority,
  usePantry: r.usePantry,
  fastDays: r.fastDays,
  constraints: { ...r.constraints, dietType: r.constraints.dietType },
  mode: r.mode,
  theme: r.theme,
});

/** Rebuilds a Resolved from a stored plan (+ optional overrides) for re-optimise / alternatives. */
export function resolvedFromPlan(plan: PlanObj, profile: Partial<IUserProfile>, patch: Partial<ReoptimizeBody> = {}): Resolved {
  const s = plan.settings;
  const sp = patch.settings;
  const diet = (patch.dietType ?? plan.dietType) as PlannerDiet;
  const slots = SLOT_ORDER.filter((x) => (sp?.slots ?? s?.slots ?? DEFAULT_SLOTS).includes(x));
  return {
    name: plan.name,
    weekStartStr: new Date(plan.weekStart).toISOString().slice(0, 10),
    weekStart: new Date(plan.weekStart),
    diet,
    budget: patch.budget ?? plan.budget.weekly,
    household: sp?.householdSize ?? s?.householdSize ?? 1,
    targets: patch.targets ?? plan.targets,
    slots: slots.length ? slots : DEFAULT_SLOTS,
    priority: sp?.priority ?? s?.priority ?? 'balanced',
    usePantry: sp?.usePantry ?? s?.usePantry ?? true,
    fastDays: diet === 'Fasting' ? (sp?.fastDays ?? s?.fastDays ?? DEFAULT_FAST_DAYS).slice(0, 2) : [],
    mode: sp?.mode ?? s?.mode ?? 'optimizer',
    theme: sp?.theme ?? s?.theme,
    constraints: {
      dietType: (sp?.constraints?.dietType ?? s?.constraints?.dietType ?? profile.dietType ?? 'none') as Constraints['dietType'],
      allergens: (sp?.constraints?.allergens ?? s?.constraints?.allergens ?? profile.allergens ?? []) as Constraints['allergens'],
      dislikes: sp?.constraints?.dislikes ?? s?.constraints?.dislikes ?? profile.dislikedIngredients ?? [],
      maxCookMinutes: sp?.constraints?.maxCookMinutes ?? s?.constraints?.maxCookMinutes,
    },
    skill: profile.cookingSkill ?? 'intermediate',
  };
}

// ---------------------------------------------------------------------------------------------------------
// Planning run (shared by generate and re-optimise)
// ---------------------------------------------------------------------------------------------------------

export interface PlanningRun {
  prepared: Prepared;
  result: OptimizeResult;
  meta: GenerateMeta;
  feasibility: Feasibility;
  engine: 'ai' | 'rules';
  ai: AiProposal | null;
  batches: PantryBatch[];
}

export interface RunOptions {
  nonce: number;
  iterations?: number;
  restarts?: number;
  maxMs?: number;
  userId: string;
  fixed?: FixedMeal[];
  avoid?: { day: number; slot: Slot; recipeId: string }[];
  extraRecipes?: PlannerRecipe[];
}

const ceil50 = (x: number) => Math.ceil(x / 50) * 50;

async function runPlanning(r: Resolved, o: RunOptions): Promise<PlanningRun> {
  const pool = await loadPool();
  const batches = await loadBatches(o.userId, r.usePantry, r.weekStart.getTime());
  const base = {
    recipes: pool,
    extraRecipes: o.extraRecipes,
    batches,
    diet: r.diet,
    settings: { householdSize: r.household, slots: r.slots, priority: r.priority, fastDays: r.fastDays, constraints: r.constraints },
    targets: r.targets,
    budget: r.budget,
    skill: r.skill,
    fixed: o.fixed,
    avoid: o.avoid,
  };
  let prepared = prepareProblem(base);
  const seed = hashSeed(o.userId, r.weekStartStr, r.diet, r.budget, r.household, r.priority, r.slots.join(','), o.nonce);

  if (prepared.pb.freeIdx.length > 0 && pool.length === 0) {
    throw new ApiError(422, 'No recipes are available to plan with yet. Ask an admin to seed recipes.');
  }

  // ---- feasibility (cheap) ----
  const f = computeFeasibility(prepared.pb, prepared.state, seed);
  const warnings: string[] = [];
  prepared.pb.cand.eligibleCount.forEach((n, i) => {
    const slot = SLOT_ORDER[i];
    const used = prepared.pb.freeIdx.some((v) => prepared.pb.varSlot[v] === i);
    if (used && n === 0) warnings.push(`No recipes match your filters for ${SLOT_LABEL[slot].toLowerCase()}. Relax a filter or add recipes.`);
    else if (used && n < 5) warnings.push(`Only ${n} recipe${n === 1 ? '' : 's'} match for ${SLOT_LABEL[slot].toLowerCase()}, so meals will repeat.`);
  });

  // ---- AI proposal (optional) ----
  let ai: AiProposal | null = null;
  let fallbackReason: string | undefined;
  if (r.mode === 'ai' && prepared.pb.freeIdx.length > 0) {
    if (!isAiConfigured()) fallbackReason = 'AI is not configured';
    else {
      try {
        ai = await proposeWithAi(prepared, { diet: r.diet, budget: r.budget, household: r.household, targets: r.targets, slots: r.slots, theme: r.theme, nonce: o.nonce, userId: o.userId });
        prepared = prepareProblem({ ...base, proposal: ai.proposal });
      } catch (err) {
        ai = null;
        fallbackReason = err instanceof AiUnavailableError ? 'AI unavailable' : err instanceof AiPlanRejected ? err.message : 'AI response invalid';
      }
    }
  }

  const iterations = o.iterations ?? (ai ? 4000 : 12000);
  const restarts = o.restarts ?? (ai ? 2 : 3);
  const result = optimize(prepared.pb, { seed, iterations, restarts, maxMs: o.maxMs ?? 8000, initial: prepared.state });

  const feasibility: Feasibility = {
    status: result.overBudget ? 'over_budget' : 'ok',
    lowerBound: f.lowerBound,
    achievableMin: f.achievableMin,
    recommendedBudget: ceil50(f.achievableMin * 1.15),
    poolBySlot: {
      breakfast: prepared.pb.cand.eligibleCount[0],
      lunch: prepared.pb.cand.eligibleCount[1],
      snack: prepared.pb.cand.eligibleCount[2],
      dinner: prepared.pb.cand.eligibleCount[3],
    },
    warnings,
  };

  let aiChanged: number | undefined;
  if (ai && prepared.pb.anchor) {
    aiChanged = 0;
    for (const v of prepared.pb.freeIdx) if (prepared.pb.anchor[v] >= 0 && result.state.rec[v] !== prepared.pb.anchor[v]) aiChanged++;
  }

  const engine: 'ai' | 'rules' = ai ? 'ai' : 'rules';
  const meta: GenerateMeta = {
    engine,
    model: ai?.model,
    cached: ai?.cached,
    fallbackReason,
    algorithm: 'greedy+simulated-annealing+1-opt',
    seed,
    seedNonce: o.nonce,
    iterations: result.iterations,
    restarts: result.restarts,
    accepted: result.accepted,
    elapsedMs: result.elapsedMs,
    truncated: result.truncated,
    initialJ: Math.round(result.initialJ * 1e4) / 1e4,
    finalJ: Math.round(result.J * 1e4) / 1e4,
    trace: result.trace,
    t0: Math.round(result.t0 * 1e5) / 1e5,
    components: { before: result.before, after: result.after },
    aiChanged,
    rejectedAliases: ai?.rejected,
    themeTitle: ai?.themeTitle,
  };
  return { prepared, result, meta, feasibility, engine, ai, batches };
}

// ---------------------------------------------------------------------------------------------------------
// Building plan objects
// ---------------------------------------------------------------------------------------------------------

type ExistingMeal = Pick<IPlannedMeal, 'locked' | 'source' | 'portion'>;

function buildDays(run: PlanningRun, r: Resolved, existing: Map<string, ExistingMeal>): IPlanDay[] {
  const { pb, c } = run.prepared;
  const { state } = run.result;
  const source: IPlannedMeal['source'] = run.engine === 'ai' ? 'ai' : 'optimizer';
  const days: IPlanDay[] = [];
  for (let d = 0; d < 7; d++) {
    const meals: IPlannedMeal[] = [];
    for (let v = 0; v < pb.S; v++) {
      if (pb.varDay[v] !== d || state.rec[v] < 0) continue;
      const slot = SLOT_ORDER[pb.varSlot[v]];
      const keep = pb.free[v] === 0 ? existing.get(`${d}:${slot}`) : undefined;
      const portion = keep?.portion ?? PORTIONS[state.por[v]];
      meals.push({
        slot,
        recipe: new Types.ObjectId(c.recipes[state.rec[v]].id),
        servings: r2(r.household * portion),
        estimatedCost: 0,
        nutrition: { ...ZERO_N },
        portion,
        locked: keep?.locked ?? false,
        source: keep?.source ?? source,
      });
    }
    for (const ph of pb.layout.placeholders[d]) {
      meals.push({ slot: ph.slot, customTitle: ph.title, servings: 0, estimatedCost: 0, nutrition: { ...ZERO_N }, portion: 1, locked: false, source: 'optimizer' });
    }
    meals.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
    days.push({ date: new Date(r.weekStart.getTime() + d * DAY_MS), dayIndex: d, fasting: pb.layout.fasting[d], meals });
  }
  return days;
}

function optimizerInfo(meta: GenerateMeta, ai: AiProposal | null): NonNullable<IMealPlan['optimizer']> {
  return {
    seed: meta.seed,
    seedNonce: meta.seedNonce,
    engine: meta.engine,
    model: meta.model,
    algorithm: meta.algorithm,
    iterations: meta.iterations,
    restarts: meta.restarts,
    accepted: meta.accepted,
    elapsedMs: meta.elapsedMs,
    truncated: meta.truncated,
    initialJ: meta.initialJ,
    finalJ: meta.finalJ,
    trace: meta.trace,
    t0: meta.t0,
    components: meta.components,
    aiRationale: ai?.rationale,
    aiTips: ai?.tips,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------

const iso = (d: Date | string) => new Date(d).toISOString();

export async function viewOf(
  plan: PlanObj,
  extra: { recipes?: Map<string, PlannerRecipe>; batches?: PantryBatch[]; userId?: string } = {}
): Promise<PlanView> {
  const ids = plan.days.flatMap((d) => d.meals.map((m) => recipeIdOf(m as never))).filter((x): x is string => Boolean(x));
  const recipes = new Map(extra.recipes ?? []);
  const missing = ids.filter((id) => !recipes.has(id));
  if (missing.length) for (const [k, v] of await loadRecipesByIds(missing)) recipes.set(k, v);
  const weekStartMs = new Date(plan.weekStart).getTime();
  const batches = extra.batches ?? (plan.settings?.usePantry === false ? [] : await loadBatches(String(plan.user), true, weekStartMs));
  const s = plan.settings;
  const analysis = analyzePlan({
    days: plan.days as unknown as DayLike[],
    recipes,
    budget: plan.budget.weekly,
    targets: plan.targets,
    household: s?.householdSize ?? 1,
    constraints: { dietType: (s?.constraints?.dietType ?? 'none') as Constraints['dietType'], allergens: (s?.constraints?.allergens ?? []) as Constraints['allergens'], dislikes: s?.constraints?.dislikes ?? [] },
    diet: plan.dietType,
    slots: (s?.slots ?? DEFAULT_SLOTS) as Slot[],
    fastDays: s?.fastDays ?? [],
    batches,
    weekStartMs,
  });

  const days = plan.days
    .slice()
    .sort((a, b) => a.dayIndex - b.dayIndex)
    .map((d) => ({
      date: iso(d.date),
      dayIndex: d.dayIndex,
      fasting: d.fasting,
      meals: d.meals.map((m): MealView => {
        const id = recipeIdOf(m as never);
        const rec = id ? recipes.get(id) : undefined;
        return {
          _id: m._id ? String(m._id) : undefined,
          slot: m.slot,
          recipe: rec ? liteOf(rec) : id ? { _id: id, title: 'Recipe unavailable' } : null,
          customTitle: m.customTitle,
          servings: m.servings,
          estimatedCost: m.estimatedCost,
          nutrition: m.nutrition,
          portion: m.portion ?? 1,
          locked: Boolean(m.locked),
          source: m.source ?? 'manual',
        };
      }),
    }));

  return {
    _id: plan._id ? String(plan._id) : undefined,
    name: plan.name,
    weekStart: iso(plan.weekStart),
    dietType: plan.dietType,
    budget: plan.budget,
    targets: plan.targets,
    days,
    totals: {
      cost: plan.totals.cost,
      nutrition: plan.totals.nutrition,
      netCost: analysis.weekly.netCost,
      pantrySavings: analysis.weekly.pantrySavings,
      pantryAsOf: analysis.asOf,
    },
    generatedBy: plan.generatedBy,
    status: plan.status,
    settings: s ? { householdSize: s.householdSize, slots: s.slots as Slot[], priority: s.priority, usePantry: s.usePantry, fastDays: s.fastDays, constraints: s.constraints as Constraints, mode: s.mode, theme: s.theme } : undefined,
    optimizer: plan.optimizer as PlanView['optimizer'],
    createdAt: plan.createdAt ? iso(plan.createdAt) : undefined,
    updatedAt: plan.updatedAt ? iso(plan.updatedAt) : undefined,
    analysis,
  };
}

export function summaryOf(p: Pick<IMealPlan, 'name' | 'weekStart' | 'dietType' | 'status' | 'generatedBy' | 'budget' | 'totals' | 'updatedAt'> & { _id: Types.ObjectId }): PlanSummary {
  return {
    _id: String(p._id),
    name: p.name,
    weekStart: iso(p.weekStart),
    dietType: p.dietType,
    status: p.status,
    generatedBy: p.generatedBy,
    budget: p.budget,
    totals: { cost: p.totals?.cost ?? 0, nutrition: p.totals?.nutrition ?? ZERO_N, netCost: p.totals?.netCost, pantrySavings: p.totals?.pantrySavings, pantryAsOf: p.totals?.pantryAsOf ? iso(p.totals.pantryAsOf) : undefined },
    updatedAt: p.updatedAt ? iso(p.updatedAt) : undefined,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Ownership + plan cap
// ---------------------------------------------------------------------------------------------------------

export async function findOwnedPlan(userId: string, id: string): Promise<PlanDoc> {
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid plan id');
  const plan = await MealPlan.findOne({ _id: id, user: userId });
  if (!plan) throw new ApiError(404, 'Meal plan not found');
  return plan;
}

async function assertCapacity(userId: string): Promise<boolean> {
  const [count, active] = await Promise.all([MealPlan.countDocuments({ user: userId }), MealPlan.exists({ user: userId, status: 'active' })]);
  if (count >= MAX_PLANS_PER_USER) throw new ApiError(409, `You can keep up to ${MAX_PLANS_PER_USER} plans. Delete an old one first.`);
  return !active;
}

// ---------------------------------------------------------------------------------------------------------
// Generate
// ---------------------------------------------------------------------------------------------------------

export async function generatePlan(userId: string, body: GenerateBody, opts: { maxMs?: number } = {}): Promise<GenerateResult> {
  const profile = await loadProfile(userId);
  const r = resolveSettings(body, profile);
  const makeActive = body.dryRun ? false : await assertCapacity(userId);
  const run = await runPlanning(r, { nonce: body.seedNonce ?? 0, iterations: body.iterations, userId, maxMs: opts.maxMs });

  const days = buildDays(run, r, new Map());
  const recipes = new Map(run.prepared.c.recipes.map((x) => [x.id, x] as const));
  const totals = recomputeDays(days as unknown as DayLike[], recipes, r.household);
  const obj: PlanObj = {
    user: new Types.ObjectId(userId),
    name: r.name,
    weekStart: r.weekStart,
    dietType: r.diet,
    budget: { weekly: r.budget, currency: 'INR' },
    targets: r.targets,
    days,
    totals: { ...totals, netCost: r2(run.result.net), pantrySavings: r2(run.result.savings), pantryAsOf: new Date() },
    generatedBy: run.engine === 'ai' ? 'ai' : 'optimizer',
    status: makeActive ? 'active' : 'draft',
    settings: settingsOf(r),
    optimizer: optimizerInfo(run.meta, run.ai),
  };

  if (body.dryRun) {
    const view = await viewOf(obj, { recipes, batches: run.batches });
    return { ...view, feasibility: run.feasibility, meta: run.meta };
  }
  const doc = await MealPlan.create(obj);
  const view = await viewOf(doc.toObject(), { recipes, batches: run.batches });
  return { ...view, feasibility: run.feasibility, meta: run.meta };
}

// ---------------------------------------------------------------------------------------------------------
// Re-optimise (lock aware)
// ---------------------------------------------------------------------------------------------------------

export async function reoptimizePlan(userId: string, doc: PlanDoc, body: ReoptimizeBody, opts: { maxMs?: number } = {}): Promise<GenerateResult> {
  const profile = await loadProfile(userId);
  const plain = doc.toObject() as unknown as PlanObj;
  const r = resolvedFromPlan(plain, profile, body);
  const nonce = body.seedNonce ?? (plain.optimizer?.seedNonce ?? 0) + 1;

  if ((body.scope === 'meal' || body.scope === 'day') && body.dayIndex === undefined) throw new ApiError(400, 'dayIndex is required for this scope');
  if (body.scope === 'meal' && !body.slot) throw new ApiError(400, 'slot is required for scope "meal"');

  // meals that stay exactly as they are
  const fixed: FixedMeal[] = [];
  const avoid: { day: number; slot: Slot; recipeId: string }[] = [];
  const existing = new Map<string, ExistingMeal>();
  for (const d of plain.days) {
    for (const m of d.meals) {
      const id = recipeIdOf(m as never);
      if (!id) continue;
      const free = body.scope === 'unlocked' ? !m.locked : body.scope === 'day' ? d.dayIndex === body.dayIndex && !m.locked : d.dayIndex === body.dayIndex && m.slot === body.slot;
      if (free) {
        if (body.scope !== 'unlocked') avoid.push({ day: d.dayIndex, slot: m.slot, recipeId: id });
        continue;
      }
      fixed.push({ day: d.dayIndex, slot: m.slot, recipeId: id, portion: m.portion ?? 1 });
      existing.set(`${d.dayIndex}:${m.slot}`, { locked: m.locked, source: m.source, portion: m.portion });
    }
  }
  const extra = await loadRecipesByIds(fixed.map((f) => f.recipeId));
  const run = await runPlanning(r, { nonce, iterations: body.iterations, userId, fixed, avoid, extraRecipes: [...extra.values()], maxMs: opts.maxMs });

  const days = buildDays(run, r, existing);
  const recipes = new Map(run.prepared.c.recipes.map((x) => [x.id, x] as const));
  const totals = recomputeDays(days as unknown as DayLike[], recipes, r.household);

  doc.set({
    dietType: r.diet,
    budget: { weekly: r.budget, currency: 'INR' },
    targets: r.targets,
    days,
    totals: { ...totals, netCost: r2(run.result.net), pantrySavings: r2(run.result.savings), pantryAsOf: new Date() },
    generatedBy: run.engine === 'ai' ? 'ai' : 'optimizer',
    settings: settingsOf(r),
    optimizer: optimizerInfo(run.meta, run.ai),
  });
  await doc.save();
  const view = await viewOf(doc.toObject(), { recipes, batches: run.batches });
  return { ...view, feasibility: run.feasibility, meta: run.meta };
}

// ---------------------------------------------------------------------------------------------------------
// Alternatives
// ---------------------------------------------------------------------------------------------------------

export async function alternativesFor(userId: string, plan: PlanObj, dayIndex: number, slot: Slot, limit: number): Promise<Alternative[]> {
  const profile = await loadProfile(userId);
  const r = resolvedFromPlan(plan, profile);
  const pool = await loadPool();
  const batches = await loadBatches(userId, r.usePantry, r.weekStart.getTime());

  const fixed: FixedMeal[] = [];
  for (const d of plan.days) {
    for (const m of d.meals) {
      const id = recipeIdOf(m as never);
      if (id && !(d.dayIndex === dayIndex && m.slot === slot)) fixed.push({ day: d.dayIndex, slot: m.slot, recipeId: id, portion: m.portion ?? 1 });
    }
  }
  const current = plan.days.find((d) => d.dayIndex === dayIndex)?.meals.find((m) => m.slot === slot);
  const curId = current ? recipeIdOf(current as never) : null;
  const extra = await loadRecipesByIds([...fixed.map((f) => f.recipeId), ...(curId ? [curId] : [])]);
  const fixedWithCurrent = curId ? [...fixed, { day: dayIndex, slot, recipeId: curId, portion: current?.portion ?? 1 }] : fixed;
  // the slot must exist as a variable even when empty
  const prepared = prepareProblem({
    recipes: pool,
    extraRecipes: [...extra.values()],
    batches,
    diet: r.diet,
    settings: { householdSize: r.household, slots: [...new Set([...r.slots, slot])], priority: r.priority, fastDays: r.fastDays, constraints: r.constraints },
    targets: r.targets,
    budget: r.budget,
    skill: r.skill,
    fixed: fixedWithCurrent,
  });
  const v = prepared.pb.varIndex[dayIndex * 4 + SLOT_ORDER.indexOf(slot)];
  if (v < 0) throw new ApiError(400, 'That slot is not part of this plan');
  const alts = alternatives(prepared.pb, prepared.state, v, limit);
  const c = prepared.c;
  const target = prepared.pb.varKcal[v];
  const cur = prepared.state.rec[v];
  const curKcal = cur >= 0 ? c.kcal[cur] * PORTIONS[prepared.state.por[v]] : 0;
  const cuisinesElsewhere = new Set<string>();
  for (const f of fixed) cuisinesElsewhere.add((extra.get(f.recipeId)?.cuisine ?? '').toLowerCase());

  return alts.map((a): Alternative => {
    const rec = c.recipes[a.rec];
    const reasons: string[] = [];
    if (a.dNet <= -5) reasons.push(`Saves Rs ${Math.round(-a.dNet)}`);
    else if (a.dNet >= 5) reasons.push(`Rs ${Math.round(a.dNet)} more`);
    if (a.dProtein >= 5) reasons.push(`+${Math.round(a.dProtein)} g protein`);
    if (target > 0 && cur >= 0 && Math.abs(curKcal + a.dKcal - target) < Math.abs(curKcal - target) - 20) reasons.push('Closer to your calorie target');
    if (a.dGross - a.dNet > 5) reasons.push('Uses pantry items');
    if (rec.cuisine && !cuisinesElsewhere.has(rec.cuisine.toLowerCase())) reasons.push(`New cuisine: ${rec.cuisine}`);
    if (!reasons.length) reasons.push('Similar cost and nutrition');
    return { recipe: liteOf(rec), portion: PORTIONS[a.por], deltaCost: r2(a.dGross), deltaKcal: Math.round(a.dKcal), deltaProtein: Math.round(a.dProtein * 10) / 10, deltaJ: Math.round(a.J * 1e4) / 1e4, reasons: reasons.slice(0, 3) };
  });
}

// ---------------------------------------------------------------------------------------------------------
// Manual edits
// ---------------------------------------------------------------------------------------------------------

function ensureDay(days: IPlanDay[], dayIndex: number, weekStart: Date): IPlanDay {
  let day = days.find((d) => d.dayIndex === dayIndex);
  if (!day) {
    day = { date: new Date(new Date(weekStart).getTime() + dayIndex * DAY_MS), dayIndex, meals: [] };
    days.push(day);
    days.sort((a, b) => a.dayIndex - b.dayIndex);
  }
  return day;
}

/** Recomputes totals + pantry snapshot from the (mutated) plain plan and saves the document. */
export async function saveMutated(doc: PlanDoc, plain: PlanObj, recipes: Map<string, PlannerRecipe>): Promise<PlanView> {
  const household = plain.settings?.householdSize ?? 1;
  const totals = recomputeDays(plain.days as unknown as DayLike[], recipes, household);
  const view = await viewOf({ ...plain, totals: { ...plain.totals, ...totals } }, { recipes });
  doc.set({
    name: plain.name,
    days: plain.days,
    dietType: plain.dietType,
    budget: plain.budget,
    targets: plain.targets,
    settings: plain.settings,
    totals: { ...totals, netCost: view.analysis.weekly.netCost, pantrySavings: view.analysis.weekly.pantrySavings, pantryAsOf: new Date() },
  });
  await doc.save();
  return { ...view, updatedAt: doc.updatedAt ? iso(doc.updatedAt) : view.updatedAt };
}

export interface MealEdit {
  dayIndex: number;
  slot: Slot;
  action: 'set' | 'clear' | 'lock' | 'unlock' | 'portion' | 'custom';
  recipeId?: string;
  portion?: number;
  locked?: boolean;
  customTitle?: string;
  source?: IPlannedMeal['source'];
}

export async function editMeal(userId: string, planId: string, edit: MealEdit): Promise<PlanView> {
  const doc = await findOwnedPlan(userId, planId);
  const plain = doc.toObject() as unknown as PlanObj;
  const household = plain.settings?.householdSize ?? 1;
  const day = ensureDay(plain.days, edit.dayIndex, plain.weekStart);
  const idx = day.meals.findIndex((m) => m.slot === edit.slot);
  const existing = idx >= 0 ? day.meals[idx] : undefined;

  const recipes = new Map<string, PlannerRecipe>();
  if (edit.action === 'set') {
    if (existing?.locked) throw new ApiError(409, 'That meal is locked. Unlock it first.');
    const found = await loadRecipesByIds([edit.recipeId as string]);
    if (!found.has(edit.recipeId as string)) throw new ApiError(404, 'Recipe not found');
    for (const [k, v] of found) recipes.set(k, v);
    const portion = Math.min(3, Math.max(0.25, edit.portion ?? 1));
    const meal: IPlannedMeal = {
      slot: edit.slot,
      recipe: new Types.ObjectId(edit.recipeId),
      servings: r2(household * portion),
      estimatedCost: 0,
      nutrition: { ...ZERO_N },
      portion,
      locked: edit.locked ?? false,
      source: edit.source ?? 'manual',
    };
    if (idx >= 0) day.meals[idx] = meal;
    else day.meals.push(meal);
  } else if (edit.action === 'clear') {
    if (idx < 0) throw new ApiError(404, 'There is no meal in that slot');
    if (existing?.locked) throw new ApiError(409, 'That meal is locked. Unlock it first.');
    day.meals.splice(idx, 1);
  } else if (edit.action === 'custom') {
    if (existing?.locked) throw new ApiError(409, 'That meal is locked. Unlock it first.');
    const meal: IPlannedMeal = { slot: edit.slot, customTitle: edit.customTitle, servings: 0, estimatedCost: 0, nutrition: { ...ZERO_N }, portion: 1, locked: true, source: 'manual' };
    if (idx >= 0) day.meals[idx] = meal;
    else day.meals.push(meal);
  } else {
    if (!existing) throw new ApiError(404, 'There is no meal in that slot');
    if (edit.action === 'lock' || edit.action === 'unlock') {
      if (!recipeIdOf(existing as never) && !existing.customTitle) throw new ApiError(400, 'Only planned meals can be locked');
      existing.locked = edit.action === 'lock';
    } else if (edit.action === 'portion') {
      if (!recipeIdOf(existing as never)) throw new ApiError(400, 'Only recipe meals have a portion');
      existing.portion = Math.min(3, Math.max(0.25, edit.portion ?? 1));
      existing.servings = r2(household * existing.portion);
    }
  }
  day.meals.sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));

  const ids = plain.days.flatMap((d) => d.meals.map((m) => recipeIdOf(m as never))).filter((x): x is string => Boolean(x));
  for (const [k, v] of await loadRecipesByIds(ids.filter((id) => !recipes.has(id)))) recipes.set(k, v);
  return saveMutated(doc, plain, recipes);
}

/** §8b `POST /api/meal-plans/:id/add-meal` */
export async function addMeal(userId: string, planId: string, input: { dayIndex: number; slot: Slot; recipeId: string; servings?: number; locked?: boolean }): Promise<PlanView> {
  const doc = await findOwnedPlan(userId, planId);
  const household = doc.settings?.householdSize ?? 1;
  const portion = input.servings !== undefined ? Math.min(3, Math.max(0.25, input.servings / household)) : 1;
  return editMeal(userId, planId, { dayIndex: input.dayIndex, slot: input.slot, action: 'set', recipeId: input.recipeId, portion, locked: input.locked ?? true, source: 'manual' });
}

// ---------------------------------------------------------------------------------------------------------
// Create / patch / activate
// ---------------------------------------------------------------------------------------------------------

export async function createEmptyPlan(
  userId: string,
  input: { name?: string; weekStart: string; dietType: PlannerDiet; budget: number; householdSize: number; targets?: Targets }
): Promise<PlanView> {
  const profile = await loadProfile(userId);
  const makeActive = await assertCapacity(userId);
  const weekStartStr = mondayOf(input.weekStart);
  const weekStart = new Date(`${weekStartStr}T00:00:00Z`);
  const settings: IPlanSettings = {
    householdSize: input.householdSize,
    slots: DEFAULT_SLOTS,
    priority: 'balanced',
    usePantry: true,
    fastDays: input.dietType === 'Fasting' ? DEFAULT_FAST_DAYS : [],
    constraints: { dietType: profile.dietType ?? 'none', allergens: profile.allergens ?? [], dislikes: profile.dislikedIngredients ?? [] },
    mode: 'optimizer',
  };
  const doc = await MealPlan.create({
    user: userId,
    name: input.name?.trim() || `${input.dietType} week of ${weekStartStr}`,
    weekStart,
    dietType: input.dietType,
    budget: { weekly: input.budget, currency: 'INR' },
    targets: input.targets ?? defaultTargets(profile, input.dietType),
    days: Array.from({ length: 7 }, (_, i) => ({ date: new Date(weekStart.getTime() + i * DAY_MS), dayIndex: i, meals: [] })),
    totals: { cost: 0, nutrition: ZERO_N },
    generatedBy: 'manual',
    status: makeActive ? 'active' : 'draft',
    settings,
  });
  return viewOf(doc.toObject());
}

/** Demotes every other active plan, then promotes this one (never relies on the partial unique index alone). */
export async function activatePlan(doc: PlanDoc): Promise<void> {
  await MealPlan.updateMany({ user: doc.user, status: 'active', _id: { $ne: doc._id } }, { $set: { status: 'draft' } });
  doc.status = 'active';
  try {
    await doc.save();
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new ApiError(409, 'Another plan was activated at the same time. Try again.');
    throw err;
  }
}

export { loadProfile, loadBatches };

/**
 * The optional AI `theme` is the only free text sent to the model. Longer than 30 chars -> Prompt Guard; flagged
 * text is rejected with 400 and logged as a security event (ARCHITECTURE 8).
 */
export async function assertSafeTheme(theme: string | undefined, ctx: { ip: string; path: string; userAgent?: string }): Promise<void> {
  if (!theme || theme.length <= 30) return;
  const g = await scorePromptInjection(theme);
  if (!g.flagged) return;
  await logSecurityEvent({ type: 'prompt_injection', severity: 'medium', ip: ctx.ip, path: ctx.path, userAgent: ctx.userAgent, payload: theme.slice(0, 120), blocked: true, details: { feature: 'meal-planner', score: g.score } });
  throw new ApiError(400, 'That theme looks like an instruction rather than a meal theme. Describe a cuisine or mood instead.', { theme: ['Rejected by the safety filter'] });
}
