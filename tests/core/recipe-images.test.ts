import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recipeSeedData } from '@/lib/seed/data/recipes';
import { plannerPoolRecipes } from '@/features/meal-planner/data/plannerPool';
import { RECIPE_IMAGE_DIR, recipeImageSlug, recipeImageUrl } from '@/lib/seed/recipe-image';
import { CHEF_IMAGES, FALLBACK_CHEF_IMAGE } from '@/features/recommendations/data/chefImages';
import { FALLBACK_IMAGE } from '@/components/ui/SmartImage';

/**
 * "Images with proper name": every seeded recipe has its own local photo named after its title
 * (public/images/recipes/<title-slug>.jpg), referenced from the seed data by that root-relative URL, and every
 * <img> / <SmartImage> in the app says what it shows. WHAT the photo shows was checked by eye when the files were added
 * (see the table in the hand-over notes); these tests keep the naming, the files and the alt text from regressing.
 */
const PUBLIC = join(process.cwd(), 'public');
const RECIPE_DIR = join(PUBLIC, 'images', 'recipes');
const allSeedRecipes = [...recipeSeedData, ...plannerPoolRecipes];

describe('recipe image slugs', () => {
  it('turns a title into a lowercase ASCII hyphenated file name', () => {
    expect(recipeImageSlug('Butter Chicken')).toBe('butter-chicken');
    expect(recipeImageSlug('Chole with Roti')).toBe('chole-with-roti');
    expect(recipeImageSlug('  Crème Brûlée & Co.  ')).toBe('creme-brulee-co');
    expect(recipeImageUrl('Butter Chicken')).toBe(`${RECIPE_IMAGE_DIR}/butter-chicken.jpg`);
    expect(RECIPE_IMAGE_DIR).toBe('/images/recipes');
  });
});

describe('seeded recipe images', () => {
  it('covers every core and planner-pool recipe, each with a unique, title-derived file name', () => {
    expect(allSeedRecipes.length).toBe(recipeSeedData.length + plannerPoolRecipes.length);
    const urls = allSeedRecipes.map((r) => r.image.url);
    expect(new Set(urls).size, 'two recipes point at the same file').toBe(urls.length);
    for (const r of allSeedRecipes) {
      expect(r.image.url, r.title).toBe(`/images/recipes/${recipeImageSlug(r.title)}.jpg`);
      expect(r.image.url, r.title).toMatch(/^\/images\/recipes\/[a-z0-9]+(-[a-z0-9]+)*\.jpg$/);
    }
  });

  it('every referenced file exists, is a real JPEG of a sensible size, and no photo is used for two recipes', () => {
    const digests = new Map<string, string>();
    for (const r of allSeedRecipes) {
      const file = join(PUBLIC, r.image.url);
      expect(existsSync(file), `${r.title}: ${r.image.url} is missing`).toBe(true);
      const bytes = readFileSync(file);
      expect([bytes[0], bytes[1], bytes[2]], `${r.title} is not a JPEG`).toEqual([0xff, 0xd8, 0xff]);
      expect(bytes.length, `${r.title} is too small to be a photo`).toBeGreaterThan(10 * 1024);
      expect(bytes.length, `${r.title} is too heavy (optimise it)`).toBeLessThan(250 * 1024);
      const digest = createHash('sha256').update(bytes).digest('hex');
      expect(digests.get(digest), `${r.title} uses the same picture as ${digests.get(digest)}`).toBeUndefined();
      digests.set(digest, r.title);
    }
  });

  it('has no orphan files in public/images/recipes (every file belongs to a seeded recipe)', () => {
    const referenced = new Set(allSeedRecipes.map((r) => r.image.url.split('/').pop()));
    const onDisk = readdirSync(RECIPE_DIR).filter((f) => statSync(join(RECIPE_DIR, f)).isFile());
    expect(onDisk.filter((f) => !referenced.has(f))).toEqual([]);
  });

  it('keeps the sample publicIds of the core recipes (they are not Cloudinary ids and are never deleted)', () => {
    expect(recipeSeedData.find((r) => r.title === 'Classic Pancakes')?.image.publicId).toBe('sample-pancakes');
  });
});

describe('placeholder and AI chef images', () => {
  it('the SmartImage fallback is a local file, not a hot-linked photo of some other dish', () => {
    expect(FALLBACK_IMAGE).toBe('/images/image-placeholder.svg');
    expect(existsSync(join(PUBLIC, FALLBACK_IMAGE))).toBe(true);
    expect(FALLBACK_CHEF_IMAGE).toBe(FALLBACK_IMAGE);
  });

  it('every AI Chef pool image is the photo of a core seed recipe', () => {
    const seedUrls = new Set(recipeSeedData.map((r) => r.image.url));
    for (const url of Object.values(CHEF_IMAGES)) expect(seedUrls.has(url), url).toBe(true);
  });
});

describe('alt text of recipe images in the UI source', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : /\.tsx$/.test(name) ? [full] : [];
    });
  const GENERIC = /^(image|images|img|photo|picture|pic|recipe|preview|thumbnail)$/i;

  it('every <img> / <SmartImage> carries a meaningful alt (no missing, empty or generic alt)', () => {
    const problems: string[] = [];
    for (const file of walk(join(process.cwd(), 'src'))) {
      const source = readFileSync(file, 'utf8');
      for (const tag of source.matchAll(/<(?:SmartImage|img)\b[^>]*?\/>|<(?:SmartImage|img)\b[^>]*?[^=]>/gs)) {
        // an `<img ...>` inside a string literal is sample text (e.g. the WAF playground's XSS payload), not markup
        if (/['"`]/.test(source[tag.index - 1] ?? '')) continue;
        const alt = /\balt=(?:"([^"]*)"|\{([^}]*)\})/.exec(tag[0]);
        const where = `${file.replace(process.cwd(), '')}: ${tag[0].replace(/\s+/g, ' ').slice(0, 80)}`;
        if (!alt) problems.push(`no alt - ${where}`);
        else if (alt[1] !== undefined && (alt[1].trim() === '' || GENERIC.test(alt[1].trim()))) problems.push(`empty/generic alt - ${where}`);
      }
    }
    expect(problems).toEqual([]);
  });
});
