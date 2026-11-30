import { Recipe } from '@/models/Recipe';
import { seedStoreIngredients } from '../store';
import { seedSampleRecipes } from '../recipes';
import type { SeedContext, SeedModule } from '../types';

/**
 * Core seed (order 0):
 *  - admin + demo users from the SEED_* env vars (upserted by the runner before any module runs, so every
 *    module - including this one - receives them in `ctx.users`; admin gets role `admin`, the demo user a
 *    filled-in `profile`)
 *  - the store ingredients (Shopping page)
 *  - the sample recipes, enriched via enrichRecipe() with `source: 'seed'`
 */
export const coreSeedModule: SeedModule = {
  name: 'core',
  order: 0,

  async run(ctx: SeedContext): Promise<string> {
    const { force, log, users } = ctx;

    log(
      `  users: admin ${users.admin ? users.admin.email : '(not configured)'}, demo ${
        users.demo ? users.demo.email : '(not configured)'
      }, system ${users.system.email}`
    );

    const ing = await seedStoreIngredients({ force });
    log(`  ingredients: ${ing.created} created, ${ing.updated} updated, ${ing.skipped} already present`);

    const rec = await seedSampleRecipes({ force, system: users.system });
    log(`  recipes: ${rec.created} created, ${rec.updated} updated, ${rec.skipped} already present`);

    // Give the demo user a few favourites so the Favorites page is not empty.
    let favs = 0;
    if (users.demo && users.demo.favorites.length === 0) {
      const picks = await Recipe.find({ source: 'seed' }).sort({ createdAt: 1 }).limit(3).select('_id');
      if (picks.length) {
        users.demo.favorites = picks.map((p) => p._id);
        await users.demo.save();
        favs = picks.length;
      }
    }

    return `${ing.total} store ingredients, ${rec.total} recipes (${rec.created} new)${favs ? `, ${favs} demo favourites` : ''}`;
  },
};

export default coreSeedModule;
