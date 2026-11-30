import { Recipe } from '@/models/Recipe';
import { enrichRecipe } from '@/lib/food';
import { plannerPoolRecipes } from '@/features/meal-planner/data/plannerPool';
import type { SeedContext, SeedModule } from '../types';

/**
 * Recipes pack (order 10) - the only seed besides `core` that adds Recipe documents.
 *
 * ~69 Indian budget recipes (breakfast / lunch / dinner / snack; vegan, vegetarian, keto and non-veg) so the
 * meal-planner optimiser has a rich pool under strict diet / allergen filters. Every recipe is enriched with
 * enrichRecipe() (nutrition, allergens, diet tags, cost) and tagged `planner-pool`.
 *
 * Idempotent: matched by `{ title, source: 'seed' }`. Without --force existing ones are skipped; with --force
 * their content is rewritten while `_id`, likes and comments are kept.
 */
export const recipesPackSeedModule: SeedModule = {
  name: 'recipes-pack',
  order: 10,

  async run(ctx: SeedContext): Promise<string> {
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const raw of plannerPoolRecipes) {
      const enriched = enrichRecipe({ ingredients: raw.ingredients, servings: raw.servings });
      const content = {
        title: raw.title,
        description: raw.description,
        image: raw.image,
        ingredients: enriched.ingredients,
        steps: raw.steps,
        prepTime: raw.prepTime,
        cookTime: raw.cookTime,
        servings: raw.servings,
        difficulty: raw.difficulty,
        category: raw.category,
        dietType: raw.dietType,
        cuisine: raw.cuisine,
        tags: raw.tags,
        nutrition: enriched.nutrition,
        allergens: enriched.allergens,
        dietTags: enriched.dietTags,
        estimatedCost: enriched.estimatedCost,
      };

      const existing = await Recipe.findOne({ title: raw.title, source: 'seed' });
      if (!existing) {
        await Recipe.create({ ...content, source: 'seed', author: ctx.users.system._id });
        created++;
      } else if (ctx.force) {
        existing.set(content);
        await existing.save();
        updated++;
      } else {
        skipped++;
      }
    }

    ctx.log(`  recipes-pack: ${created} created, ${updated} updated, ${skipped} already present`);
    return `${plannerPoolRecipes.length} planner-pool recipes (${created} new)`;
  },
};

export default recipesPackSeedModule;
