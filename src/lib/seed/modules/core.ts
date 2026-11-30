import { Recipe } from '@/models/Recipe';
import { seedStoreIngredients } from '../store';
import { seedSampleRecipes } from '../recipes';
import type { SeedContext, SeedModule } from '../types';

/** Core recipes that pass the demo profile (verdict "safe" in the dietary engine); the first two are also dairy-free. */
const DEMO_FAVOURITE_TITLES = ['Veggie Buddha Bowl', 'Vegetable Stir Fry', 'Greek Salad', 'Caprese Sandwich'];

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

    // Give the demo user a few favourites so the Favorites page is not empty. They must pass the demo profile
    // (DEMO_PROFILE: vegetarian, peanut allergy, lactose intolerance, dislikes mushroom / bitter gourd), so they are
    // picked by title and re-checked against the stored diet tags / allergens. `--force` also replaces the favourites a
    // previous seed run left behind (older seeds picked chicken / egg recipes).
    let favs = 0;
    if (users.demo && (force || users.demo.favorites.length === 0)) {
      const found = await Recipe.find({
        source: 'seed',
        title: { $in: DEMO_FAVOURITE_TITLES },
        dietTags: 'vegetarian',
        allergens: { $nin: ['peanuts'] },
      }).select('_id title');
      const picks = [...found].sort(
        (a, b) => DEMO_FAVOURITE_TITLES.indexOf(a.title) - DEMO_FAVOURITE_TITLES.indexOf(b.title)
      );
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
