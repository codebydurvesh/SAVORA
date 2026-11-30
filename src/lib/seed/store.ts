import { Ingredient } from '@/models/Ingredient';
import { ingredientSeedData } from './data/ingredients';

export interface SeedStoreResult {
  created: number;
  updated: number;
  skipped: number;
  total: number;
}

/**
 * Seeds the store ingredient catalogue (old `POST /api/ingredients/seed`).
 * Idempotent: ingredients are matched by name. Without `force` existing ingredients are left untouched;
 * with `force` they are overwritten with the seed data again (their _ids stay stable).
 */
export async function seedStoreIngredients(opts: { force: boolean }): Promise<SeedStoreResult> {
  const ops = ingredientSeedData.map((doc) => ({
    updateOne: {
      filter: { name: doc.name },
      update: opts.force ? { $set: doc } : { $setOnInsert: doc },
      upsert: true,
    },
  }));
  const res = await Ingredient.bulkWrite(ops, { ordered: false });
  const created = res.upsertedCount;
  const updated = opts.force ? Math.max(0, ingredientSeedData.length - created) : 0;
  const skipped = opts.force ? 0 : ingredientSeedData.length - created;
  return { created, updated, skipped, total: ingredientSeedData.length };
}
