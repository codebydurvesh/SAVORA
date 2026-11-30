import { Types } from 'mongoose';
import { scaleNutrients } from '@/lib/food/nutrients';
import type { Nutrients } from '@/lib/food/types';
import { analyzeRecipe } from '@/features/nutrition/lib/analyzer';
import { coverageFraction } from '@/features/nutrition/lib/coverage';
import { addDays, utcDay } from '@/features/nutrition/lib/dates';
import { toTargets } from '@/features/nutrition/lib/targets';
import type { Meal } from '@/features/nutrition/types';
import { NutritionLog } from '@/models/NutritionLog';
import { Recipe } from '@/models/Recipe';
import type { SeedContext, SeedModule } from '../types';

/**
 * Nutrition seed (order 50): 30 days of food log for the demo user, scaled to the demo profile's targets
 * (CONV `DEMO_PROFILE`: 1900 kcal, 95/240/55 - never recomputed or overwritten here), so the rings, trend chart,
 * streak and coach all have something real to show. Uses vegetarian, peanut-free recipes (the demo user's diet).
 *
 * Deterministic (mulberry32 seeded per day) and idempotent: it replaces only the demo user's `seed: true` entries.
 * 3 days are skipped, one day is a ~135 % "treat" day, and today is only partly logged (breakfast + lunch).
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const CATEGORY_MEAL: Record<string, Meal> = { Breakfast: 'breakfast', Lunch: 'lunch', Dinner: 'dinner', Snack: 'snack', Dessert: 'snack', Beverage: 'snack' };
const MEAL_TIME: Record<Meal, string> = { breakfast: '08:30', lunch: '13:00', snack: '17:00', dinner: '20:30' };
const SKIP_OFFSETS = new Set([6, 13, 22]);
const TREAT_OFFSET = 11;
const DAYS = 30;

interface Candidate {
  id: Types.ObjectId;
  title: string;
  perServing: Nutrients;
  coverage: number;
  meal: Meal | null;
}

const snap = (q: number) => Math.min(2, Math.max(0.5, Math.round(q * 4) / 4));

export const nutritionSeedModule: SeedModule = {
  name: 'nutrition',
  order: 50,

  async run(ctx: SeedContext): Promise<string> {
    const demo = ctx.users.demo;
    if (!demo) {
      ctx.log('  skipped: no demo user');
      return 'skipped';
    }

    // vegetarian + peanut-free first (the demo diet); fall back to any recipe when tags are not built yet
    let docs = await Recipe.find({ dietTags: 'vegetarian', allergens: { $ne: 'peanuts' } }).select('title servings category ingredients').lean();
    if (docs.length < 6) docs = await Recipe.find({ allergens: { $ne: 'peanuts' } }).select('title servings category ingredients').lean();
    // respect the demo user's dislikes (e.g. mushroom, bitter gourd) so the log looks like a real person's
    const dislikes = (demo.profile?.dislikedIngredients ?? []).map((d) => d.toLowerCase()).filter(Boolean);
    const disliked = (r: { title: string; ingredients: { name: string }[] }) =>
      dislikes.some((d) => r.title.toLowerCase().includes(d) || r.ingredients.some((i) => i.name.toLowerCase().includes(d)));
    const pool: Candidate[] = [];
    for (const r of docs) {
      if (disliked(r)) continue;
      const a = analyzeRecipe({ ingredients: r.ingredients, servings: r.servings, category: r.category });
      if (a.coverage.score < 0.6 || a.perServing.calories < 80 || a.perServing.calories > 900) continue;
      pool.push({ id: r._id, title: r.title, perServing: a.perServing, coverage: coverageFraction(a.coverage.score), meal: CATEGORY_MEAL[r.category] ?? null });
    }
    if (pool.length === 0) {
      ctx.log('  skipped: no usable recipes (run the core seed first)');
      return 'skipped (no recipes)';
    }

    const targets = toTargets(demo.profile);
    const end = utcDay();
    const byMeal = (m: Meal) => {
      const own = pool.filter((c) => c.meal === m);
      return own.length >= 2 ? own : pool;
    };

    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; offset < DAYS; offset++) {
      if (SKIP_OFFSETS.has(offset)) continue;
      const date = addDays(end, -offset);
      const rng = mulberry32(hash(date));
      const meals: Meal[] = offset === 0 ? ['breakfast', 'lunch'] : rng() < 0.55 ? ['breakfast', 'lunch', 'snack', 'dinner'] : ['breakfast', 'lunch', 'dinner'];

      const picks = meals.map((meal) => {
        const list = byMeal(meal);
        return { meal, c: list[Math.floor(rng() * list.length)], q: 0.75 + Math.floor(rng() * 4) * 0.25 };
      });
      const rawKcal = picks.reduce((s, p) => s + p.c.perServing.calories * p.q, 0);
      const goalFactor = offset === TREAT_OFFSET ? 1.35 : offset === 0 ? 0.55 : 0.82 + rng() * 0.3;
      const scale = rawKcal > 0 ? (targets.calories * goalFactor) / rawKcal : 1;

      for (const p of picks) {
        const amount = snap(p.q * scale);
        rows.push({
          user: demo._id,
          date,
          meal: p.meal,
          source: 'recipe',
          name: p.c.title.slice(0, 100),
          recipe: p.c.id,
          portion: { amount, unit: 'serving' },
          basis: p.c.perServing,
          nutrients: scaleNutrients(p.c.perServing, amount),
          coverage: p.c.coverage,
          loggedAt: new Date(`${date}T${MEAL_TIME[p.meal]}:00.000Z`),
          seed: true,
        });
      }
    }

    await NutritionLog.deleteMany({ user: demo._id, seed: true });
    if (rows.length) await NutritionLog.insertMany(rows);
    return `${rows.length} log entries over ${DAYS - SKIP_OFFSETS.size} days for the demo user (target ${targets.calories} kcal)`;
  },
};

export default nutritionSeedModule;
