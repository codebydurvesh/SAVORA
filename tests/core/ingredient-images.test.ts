import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingredientSeedData } from '@/lib/seed/data/ingredients';

/**
 * "Images with proper name" for the store catalogue: every seeded ingredient has its own local photo named after it
 * (public/images/ingredients/<name-slug>.jpg, e.g. "Bell Peppers" -> bell-peppers.jpg), referenced from the seed data by
 * that root-relative URL. WHAT each photo shows was checked by eye when the files were added; these tests keep the
 * naming, the files and the alt text from regressing.
 */
const PUBLIC = join(process.cwd(), 'public');
const INGREDIENT_DIR = join(PUBLIC, 'images', 'ingredients');
const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

describe('seeded ingredient images', () => {
  it('points every ingredient at /images/ingredients/<name-slug>.jpg, one distinct file each', () => {
    expect(ingredientSeedData).toHaveLength(45);
    const urls = ingredientSeedData.map((i) => i.image.url);
    expect(new Set(urls).size, 'two ingredients point at the same file').toBe(urls.length);
    for (const i of ingredientSeedData) {
      expect(i.image.url, i.name).toBe(`/images/ingredients/${slugify(i.name)}.jpg`);
      expect(i.image.url, i.name).toMatch(/^\/images\/ingredients\/[a-z0-9]+(-[a-z0-9]+)*\.jpg$/);
    }
  });

  it('every referenced file exists, is a real JPEG of a sensible size, and no photo is used for two ingredients', () => {
    const digests = new Map<string, string>();
    for (const i of ingredientSeedData) {
      const file = join(PUBLIC, i.image.url);
      expect(existsSync(file), `${i.name}: ${i.image.url} is missing`).toBe(true);
      const bytes = readFileSync(file);
      expect([bytes[0], bytes[1], bytes[2]], `${i.name} is not a JPEG`).toEqual([0xff, 0xd8, 0xff]);
      expect(bytes.length, `${i.name} is too small to be a photo`).toBeGreaterThan(2 * 1024);
      expect(bytes.length, `${i.name} is too heavy for a 400px thumbnail (optimise it)`).toBeLessThan(100 * 1024);
      const digest = createHash('sha256').update(bytes).digest('hex');
      expect(digests.get(digest), `${i.name} uses the same picture as ${digests.get(digest)}`).toBeUndefined();
      digests.set(digest, i.name);
    }
  });

  it('has no orphan files in public/images/ingredients (every file belongs to a seeded ingredient)', () => {
    const referenced = new Set(ingredientSeedData.map((i) => i.image.url.split('/').pop()));
    const onDisk = readdirSync(INGREDIENT_DIR).filter((f) => statSync(join(INGREDIENT_DIR, f)).isFile());
    expect(onDisk.filter((f) => !referenced.has(f))).toEqual([]);
  });

  it('keeps the unrelated seed fields untouched (only the photo changed)', () => {
    const tomatoes = ingredientSeedData.find((i) => i.name === 'Tomatoes');
    expect(tomatoes).toMatchObject({ category: 'Vegetables', unit: 'kg', pricePerUnit: 40, stock: 100 });
  });
});

describe('alt text of ingredient images in the store UI', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

  // (the cart row's alt is covered by the generic every-<SmartImage>-has-a-meaningful-alt audit in recipe-images.test.ts)
  it('the shopping card describes the photo with the ingredient name', () => {
    expect(read('src/app/(main)/shopping/page.tsx')).toMatch(/<SmartImage[^>]*alt=\{ingredient\.name\}/s);
  });

  it('the shopping card falls back to the local placeholder, not to a hot-linked photo of some other food', () => {
    expect(read('src/app/(main)/shopping/page.tsx')).not.toMatch(/pexels|istockphoto|https?:\/\//);
  });
});
