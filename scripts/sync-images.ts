/**
 * Points the seeded recipes and store ingredients that are ALREADY in MongoDB at their local, properly named photos
 * (`/images/recipes/<title-slug>.jpg`, `/images/ingredients/<name-slug>.jpg`).
 *
 *   npm run seed:images            dry run: prints what would change, writes nothing
 *   npm run seed:images -- --apply writes the new image URLs
 *
 * Why not `npm run seed`? The plain seed never touches rows that already exist, and `seed --force` also rewrites
 * ingredient prices / stock and resets the seed users' passwords. This script changes ONE field, `image.url`, on rows
 * matched by title (recipes with source 'seed') or name (ingredients); ids, likes, comments, prices, stock and every
 * user-created recipe are left alone. Idempotent: rows that already have the right URL are skipped.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(process.cwd());

function loadEnvFile(file: string): boolean {
  if (!existsSync(file)) return false;
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (!(loadEnvFile(join(ROOT, '.env.local')) || loadEnvFile(join(ROOT, '.env')))) {
    console.warn('! No .env.local found - relying on the existing environment');
  }
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set (put it in .env.local)');
    process.exit(1);
  }

  // Imported after the env is loaded.
  const { default: mongoose } = await import('mongoose');
  const { Recipe } = await import('../src/models/Recipe');
  const { Ingredient } = await import('../src/models/Ingredient');
  const { recipeSeedData } = await import('../src/lib/seed/data/recipes');
  const { plannerPoolRecipes } = await import('../src/features/meal-planner/data/plannerPool');
  const { ingredientSeedData } = await import('../src/lib/seed/data/ingredients');

  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB_NAME || 'savora' });
  console.log(`SAVORA image sync (${apply ? 'APPLY' : 'dry run'}) on database ${process.env.MONGODB_DB_NAME || 'savora'}`);

  let changed = 0;
  let same = 0;
  let missing = 0;

  const recipes = [...recipeSeedData, ...plannerPoolRecipes] as Array<{ title: string; image: { url: string } }>;
  for (const r of recipes) {
    const doc = await Recipe.findOne({ title: r.title, source: 'seed' }).select('image').lean();
    if (!doc) {
      missing++;
      console.log(`  recipe     not in the database: ${r.title}`);
    } else if (doc.image?.url === r.image.url) {
      same++;
    } else {
      changed++;
      console.log(`  recipe     ${r.title}: ${doc.image?.url ?? '(none)'} -> ${r.image.url}`);
      if (apply) await Recipe.updateOne({ _id: doc._id }, { $set: { 'image.url': r.image.url } });
    }
  }

  for (const i of ingredientSeedData) {
    const doc = await Ingredient.findOne({ name: i.name }).select('image').lean();
    if (!doc) {
      missing++;
      console.log(`  ingredient not in the database: ${i.name}`);
    } else if (doc.image?.url === i.image.url) {
      same++;
    } else {
      changed++;
      console.log(`  ingredient ${i.name}: ${doc.image?.url ?? '(none)'} -> ${i.image.url}`);
      if (apply) await Ingredient.updateOne({ _id: doc._id }, { $set: { 'image.url': i.image.url } });
    }
  }

  await mongoose.disconnect();
  console.log(`\n${apply ? 'updated' : 'would update'}: ${changed}, already correct: ${same}, not in database: ${missing}`);
  if (!apply && changed) console.log('Run `npm run seed:images -- --apply` to write the changes.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
