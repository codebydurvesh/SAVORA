import { Types } from 'mongoose';
import { constraintsFromProfile, evaluateRecipe, type ProfileLite } from '@/features/recommendations/lib/constraints';
import { extractFeatures, type RecipeFeatures, type RecipeLite } from '@/features/recommendations/lib/features';
import { toLite, type LeanRecipe } from '@/features/recommendations/server/loader';
import type { InteractionType } from '@/features/recommendations/types';
import { Recipe } from '@/models/Recipe';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import { DEMO_PROFILE } from '../users';
import type { SeedContext, SeedModule } from '../types';

/**
 * Recommendations seed (order 30): 12 persona cooks with deterministic taste clusters (fixed ObjectIds prefixed
 * `5eed`, NOT real users) + a storyline for the demo user, so collaborative filtering and "Because you liked ..."
 * look right in a fresh demo. Idempotent: every row it writes is tagged `source: 'seed'` and replaced on each run.
 * Backdated timestamps are inserted with the native driver (Mongoose timestamps would overwrite `createdAt`).
 */
interface Cand {
  r: RecipeLite;
  f: RecipeFeatures;
}

const DAY = 86_400_000;
const personaId = (i: number): Types.ObjectId => new Types.ObjectId(`5eed${(i + 1).toString(16).padStart(20, '0')}`);

/** mulberry32: tiny seeded PRNG, so the demo data is identical on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ARCHETYPES: { name: string; match: (c: Cand) => boolean }[] = [
  { name: 'Spice Lover', match: (c) => ['Indian', 'Thai'].includes(c.f.cuisine) || c.f.flavors.spicy >= 0.5 },
  { name: 'Pasta & Cheese', match: (c) => c.f.cuisine === 'Italian' || c.f.flavors.creamy >= 0.5 },
  { name: 'Bowls & Greens', match: (c) => c.f.flavors.fresh >= 0.5 || /bowl|salad/i.test(c.r.title) },
  { name: 'Sweet Tooth', match: (c) => c.r.category === 'Dessert' || c.f.flavors.sweet >= 0.5 },
  { name: 'Breakfast Club', match: (c) => c.r.category === 'Breakfast' || c.r.category === 'Beverage' },
  { name: 'Protein Grill', match: (c) => !(c.r.dietTags ?? []).includes('vegetarian') },
  { name: 'Plant-Powered', match: (c) => (c.r.dietTags ?? []).includes('vegan') },
  { name: 'Mediterranean', match: (c) => c.f.cuisine === 'Mediterranean' || c.f.flavors.fresh >= 0.5 },
  { name: 'Quick Bites', match: (c) => c.f.totalTime <= 20 },
  { name: 'Comfort Classics', match: (c) => c.f.flavors.hearty >= 0.5 && c.f.temperature === 'hot' },
  { name: 'Sip & Snack', match: (c) => ['Beverage', 'Snack'].includes(c.r.category) },
  { name: 'Explorer', match: () => true },
];

/** The demo user's story: a vegetarian, peanut-free, mushroom-free cook who likes light bowls, lassi and caprese. */
const STORY: { re: RegExp; types: InteractionType[]; ageDays: number }[] = [
  { re: /buddha bowl/i, types: ['view', 'cook', 'like'], ageDays: 3 },
  { re: /mango lassi/i, types: ['view', 'like'], ageDays: 5 },
  { re: /caprese/i, types: ['view', 'like'], ageDays: 7 },
  { re: /stir fry/i, types: ['view', 'save'], ageDays: 4 },
  { re: /greek salad/i, types: ['view'], ageDays: 2 },
  { re: /smoothie bowl/i, types: ['view'], ageDays: 1 },
];

interface Row {
  user: Types.ObjectId;
  recipe: Types.ObjectId;
  type: InteractionType;
  source: 'seed';
  createdAt: Date;
}

export const recommendationsSeedModule: SeedModule = {
  name: 'recommendations',
  order: 30,

  async run(ctx: SeedContext): Promise<string> {
    const { log, users } = ctx;
    const docs = await Recipe.find({ variantOf: { $exists: false } })
      .select('title description image.url ingredients.name ingredients.foodId category dietType cuisine tags source prepTime cookTime servings difficulty author createdAt allergens dietTags')
      .lean<LeanRecipe[]>();
    const cands: Cand[] = docs.map(toLite).map((r) => ({ r, f: extractFeatures(r) }));
    if (cands.length < 4) {
      log('  skipped: not enough recipes (run the core seed first)');
      return 'skipped';
    }

    const now = Date.now();
    const rand = prng(0x5a5a);
    const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
    const shuffle = <T>(arr: T[]): T[] => {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    const when = (maxAgeDays: number) => new Date(now - Math.floor(rand() ** 2 * maxAgeDays * DAY) - 3_600_000);

    // ---- personas ------------------------------------------------------------------------------------------
    const rows: Row[] = [];
    const likedBy = new Map<string, Types.ObjectId[]>();
    ARCHETYPES.forEach((arch, i) => {
      const user = personaId(i);
      const cluster = shuffle(cands.filter(arch.match));
      const mine = cluster.slice(0, Math.min(cluster.length, 7 + (i % 3)));
      const outliers = shuffle(cands.filter((c) => !mine.includes(c))).slice(0, 2);
      const add = (c: Cand, type: InteractionType, at: Date) => rows.push({ user, recipe: new Types.ObjectId(c.r.id), type, source: 'seed', createdAt: at });
      [...mine, ...outliers].forEach((c, idx) => {
        const at = when(60);
        add(c, 'view', new Date(at.getTime() - 3_600_000));
        const liked = rand() < 0.6 || idx < 3;
        if (liked) {
          add(c, 'like', at);
          const list = likedBy.get(c.r.id) ?? [];
          list.push(user);
          likedBy.set(c.r.id, list);
        }
        if (rand() < 0.25) add(c, 'save', at);
        if (rand() < 0.15) add(c, 'cook', at);
      });
      const off = shuffle(cands.filter((c) => !mine.includes(c) && !outliers.includes(c)));
      if (off.length) add(pick(off), 'dismiss', when(30));
    });
    const personaCount = ARCHETYPES.length;

    // ---- demo user storyline ---------------------------------------------------------------------------------
    let demoRows = 0;
    const demo = users.demo;
    if (!demo) {
      log('  no demo user configured - persona data only');
    } else {
      const profile = (demo.profile ?? DEMO_PROFILE) as unknown as ProfileLite;
      const cons = constraintsFromProfile(profile);
      const cache = new Map();
      const passes = (c: Cand) => !evaluateRecipe(c.r, c.f, cons, cache).drop;
      const used = new Set<string>();
      const demoId = demo._id as Types.ObjectId;
      const add = (c: Cand, type: InteractionType, ageDays: number) => {
        rows.push({ user: demoId, recipe: new Types.ObjectId(c.r.id), type, source: 'seed', createdAt: new Date(now - ageDays * DAY - rand() * 3_600_000) });
        demoRows++;
      };
      for (const step of STORY) {
        // regex pick first; it must itself satisfy the demo constraints, else the first passing recipe not used yet
        const hit = cands.find((c) => step.re.test(c.r.title) && !used.has(c.r.id) && passes(c));
        const chosen = hit ?? cands.find((c) => !used.has(c.r.id) && passes(c));
        if (!chosen) continue;
        used.add(chosen.r.id);
        step.types.forEach((t, k) => add(chosen, t, step.ageDays + k * 0.01));
      }
      // the one dismiss: a recipe the demo user would not eat (a non-vegetarian taco, when present)
      const dismissed = cands.find((c) => /beef tacos/i.test(c.r.title)) ?? cands.find((c) => !passes(c));
      if (dismissed) add(dismissed, 'dismiss', 6);
    }

    // ---- write (delete previous seed rows first: idempotent) --------------------------------------------------------
    const ids = Array.from({ length: personaCount }, (_, i) => personaId(i));
    await RecipeInteraction.deleteMany({ source: 'seed' });
    await Recipe.updateMany({ likes: { $in: ids } }, { $pullAll: { likes: ids } });
    if (rows.length) await RecipeInteraction.collection.insertMany(rows);
    let likesAdded = 0;
    for (const [recipeId, who] of likedBy) {
      await Recipe.updateOne({ _id: recipeId }, { $addToSet: { likes: { $each: who } } });
      likesAdded += who.length;
    }
    log(`  ${personaCount} personas, ${rows.length} interactions (${demoRows} for the demo user), ${likesAdded} persona likes`);
    return `${personaCount} personas, ${rows.length} interactions (${demoRows} demo), ${likesAdded} likes`;
  },
};

export default recommendationsSeedModule;
