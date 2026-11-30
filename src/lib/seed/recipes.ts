import { Recipe } from '@/models/Recipe';
import { enrichRecipe } from '@/lib/food';
import { recipeSeedData } from './data/recipes';
import type { SeedUserDoc } from './types';

export interface SeedRecipesResult {
  created: number;
  updated: number;
  skipped: number;
  total: number;
}

/**
 * Seeds the sample recipes (old `POST /api/recipes/seed`), authored by the system user and enriched with
 * nutrition / allergens / diet tags / cost via enrichRecipe(). Idempotent: seeded recipes are matched by
 * `{ title, source: 'seed' }`. Without `force` existing ones are skipped; with `force` their content is
 * re-written (ids, likes and comments are kept).
 */
export async function seedSampleRecipes(opts: { force: boolean; system: SeedUserDoc }): Promise<SeedRecipesResult> {
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const raw of recipeSeedData) {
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
      nutrition: enriched.nutrition,
      allergens: enriched.allergens,
      dietTags: enriched.dietTags,
      estimatedCost: enriched.estimatedCost,
    };

    const existing = await Recipe.findOne({ title: raw.title, source: 'seed' });
    if (!existing) {
      await Recipe.create({ ...content, source: 'seed', tags: [], author: opts.system._id });
      created++;
    } else if (opts.force) {
      existing.set(content);
      await existing.save();
      updated++;
    } else {
      skipped++;
    }
  }

  return { created, updated, skipped, total: recipeSeedData.length };
}
