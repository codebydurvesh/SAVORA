import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ apiFetch: vi.fn(async () => ({})) }));
vi.mock('@/lib/client/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/client/api')>('@/lib/client/api');
  return { ...actual, apiFetch: api.apiFetch };
});

import {
  adminKeys,
  createAdminRecipe,
  deleteAdminRecipe,
  deleteAdminUser,
  fetchAdminOverview,
  fetchAdminRecipe,
  fetchAdminRecipes,
  fetchAdminUsers,
  fetchCartAnalytics,
  setUserBlocked,
  updateAdminRecipe,
} from '@/features/admin/client';
import { errorMessage, formatCount, formatDate, formatDateTime, formatDay, formatInr, safeImageSrc, shorten } from '@/features/admin/lib/format';
import {
  ALLOWED_IMAGE_HOSTS,
  buildRecipeFormData,
  emptyRecipeValues,
  mapServerErrors,
  parseTags,
  validateImageFile,
  validateImageUrl,
  validateRecipeValues,
  valuesFromDetail,
  type RecipeFormValues,
} from '@/features/admin/lib/recipe-form';
import { IMG, recipeDetail } from './data';

const png = (bytes = 1024, type = 'image/png') => new File([new Uint8Array(bytes)], 'pic.png', { type });

function valid(over: Partial<RecipeFormValues> = {}): RecipeFormValues {
  return {
    ...emptyRecipeValues(),
    title: 'Dal Tadka',
    description: 'Smoky lentils',
    ingredients: [{ name: 'Toor dal', quantity: '1 cup' }],
    steps: ['Cook the dal'],
    imageMode: 'url',
    imageUrl: IMG,
    ...over,
  };
}

describe('image rules', () => {
  it('files: JPEG / PNG / WebP up to 4 MB', () => {
    expect(validateImageFile(png())).toBeNull();
    expect(validateImageFile(png(10, 'image/jpeg'))).toBeNull();
    expect(validateImageFile(png(10, 'image/webp'))).toBeNull();
    expect(validateImageFile(png(4 * 1024 * 1024))).toBeNull();
    expect(validateImageFile(png(4 * 1024 * 1024 + 1))).toBe('Image must be 4 MB or smaller');
    expect(validateImageFile(png(10, 'image/gif'))).toBe('Image must be a JPEG, PNG or WebP file');
    expect(validateImageFile(png(10, 'image/svg+xml'))).toMatch(/JPEG, PNG or WebP/);
    expect(validateImageFile(png(10, 'text/html'))).toMatch(/JPEG, PNG or WebP/);
    expect(validateImageFile(png(0))).toBe('That file is empty');
  });

  it('URLs: https on an allowed host only, compared by parsed origin', () => {
    expect(ALLOWED_IMAGE_HOSTS).toEqual(['res.cloudinary.com', 'images.pexels.com', 'media.istockphoto.com', 'images.unsplash.com']);
    for (const ok of [IMG, 'https://res.cloudinary.com/demo/image/upload/v1/x.jpg', 'https://images.unsplash.com/photo-1', 'https://media.istockphoto.com/id/1/photo.jpg', '  https://images.pexels.com/a.jpg  ']) {
      expect(validateImageUrl(ok), ok).toBeNull();
    }
    const bad: Array<[string, RegExp]> = [
      ['', /Enter an image URL/],
      ['/images/dal.jpg', /Local \/images/],
      ['http://images.pexels.com/a.jpg', /https/],
      ['https://example.com/a.jpg', /Host not allowed.*images\.pexels\.com/],
      ['https://images.pexels.com.evil.example/a.jpg', /Host not allowed/],
      ['https://images.pexels.com@evil.example/a.jpg', /credentials/],
      ['https://user:pw@images.pexels.com/a.jpg', /credentials/],
      ['https://images.pexels.com:8443/a.jpg', /Host not allowed/],
      ['javascript:alert(1)', /https/],
      ['data:image/png;base64,AAAA', /https/],
      ['//images.pexels.com/a.jpg', /Local/],
      ['not a url', /full URL/],
      [`https://images.pexels.com/${'a'.repeat(1001)}`, /too long/],
    ];
    for (const [value, message] of bad) expect(validateImageUrl(value), value).toMatch(message);
  });
});

describe('recipe form validation', () => {
  it('accepts a complete recipe in every image mode', () => {
    expect(validateRecipeValues(valid(), 'create')).toEqual({});
    expect(validateRecipeValues(valid({ imageMode: 'file', imageFile: png() }), 'create')).toEqual({});
    expect(validateRecipeValues(valid({ imageMode: 'keep' }), 'edit')).toEqual({});
  });

  it('reports every problem on its own field path', () => {
    const errors = validateRecipeValues(
      valid({ title: '  ', description: '', prepTime: '-1', cookTime: 'abc', servings: '0', tags: Array.from({ length: 21 }, (_, i) => `t${i}`).join(','), ingredients: [{ name: 'a', quantity: '' }, { name: '', quantity: '1' }], steps: ['ok', ' '], imageMode: 'file', imageFile: null }),
      'create'
    );
    expect(Object.keys(errors).sort()).toEqual(
      ['cookTime', 'description', 'image', 'ingredients.0.quantity', 'ingredients.1.name', 'prepTime', 'servings', 'steps.1.instruction', 'tags', 'title'].sort()
    );
  });

  it('a new recipe needs a picture; an existing one may keep its own', () => {
    expect(validateRecipeValues(valid({ imageMode: 'keep' }), 'create').image).toMatch(/needs an image/);
    expect(validateRecipeValues(valid({ imageMode: 'url', imageUrl: 'http://x' }), 'edit').image).toBeDefined();
    expect(validateRecipeValues(valid({ imageMode: 'file', imageFile: png(10, 'image/gif') }), 'edit').image).toMatch(/JPEG/);
  });

  it('limits mirror the server schema (title 100, description 500, cuisine 60, 60 rows)', () => {
    const e = validateRecipeValues(valid({ title: 'x'.repeat(101), description: 'x'.repeat(501), cuisine: 'x'.repeat(61), ingredients: Array.from({ length: 61 }, () => ({ name: 'a', quantity: '1' })) }), 'create');
    expect(e.title).toBeDefined();
    expect(e.description).toBeDefined();
    expect(e.cuisine).toBeDefined();
    expect(e.ingredients).toBeDefined();
  });

  it('parseTags trims, drops blanks', () => {
    expect(parseTags(' a, b ,, c ')).toEqual(['a', 'b', 'c']);
    expect(parseTags('')).toEqual([]);
  });
});

describe('recipe multipart body (same conventions as recipes/create)', () => {
  it('sends text fields, JSON strings for ingredients / steps / tags, and the image URL when there is no file', () => {
    const body = buildRecipeFormData(valid({ title: '  Dal Tadka ', cuisine: ' Indian ', tags: 'comfort, protein', ingredients: [{ name: ' Toor dal ', quantity: ' 1 cup ' }], steps: ['One', 'Two'], prepTime: '10', cookTime: '25', servings: '4' }));
    expect(body.get('title')).toBe('Dal Tadka');
    expect(body.get('description')).toBe('Smoky lentils');
    expect(body.get('category')).toBe('Lunch');
    expect(body.get('dietType')).toBe('Balanced');
    expect(body.get('difficulty')).toBe('Medium');
    expect(body.get('cuisine')).toBe('Indian');
    expect([body.get('prepTime'), body.get('cookTime'), body.get('servings')]).toEqual(['10', '25', '4']);
    expect(JSON.parse(body.get('ingredients') as string)).toEqual([{ name: 'Toor dal', quantity: '1 cup' }]);
    expect(JSON.parse(body.get('steps') as string)).toEqual([{ stepNumber: 1, instruction: 'One' }, { stepNumber: 2, instruction: 'Two' }]);
    expect(JSON.parse(body.get('tags') as string)).toEqual(['comfort', 'protein']);
    expect(body.get('imageUrl')).toBe(IMG);
    expect(body.has('image')).toBe(false);
  });

  it('file mode appends the file (not imageUrl); keep mode sends neither', () => {
    const file = png();
    const withFile = buildRecipeFormData(valid({ imageMode: 'file', imageFile: file, imageUrl: IMG }));
    expect(withFile.get('image')).toBeInstanceOf(File);
    expect((withFile.get('image') as File).name).toBe('pic.png');
    expect(withFile.has('imageUrl')).toBe(false);
    const kept = buildRecipeFormData(valid({ imageMode: 'keep', imageUrl: IMG }));
    expect(kept.has('image')).toBe(false);
    expect(kept.has('imageUrl')).toBe(false);
  });

  it('a cleared cuisine is sent blank (create: none, edit: clear)', () => {
    expect(buildRecipeFormData(valid({ cuisine: '' })).get('cuisine')).toBe('');
  });

  it('edit pre-fill: steps are ordered by number, numbers become strings, the current image is kept', () => {
    const values = valuesFromDetail(recipeDetail({ cuisine: null }));
    expect(values.steps).toEqual(['Pressure cook the dal', 'Temper with cumin and garlic']);
    expect(values).toMatchObject({ prepTime: '10', cookTime: '25', servings: '4', tags: 'comfort, protein', cuisine: '', imageMode: 'keep', imageFile: null, imageUrl: '' });
    expect(values.ingredients).toEqual([{ name: 'Toor dal', quantity: '1 cup' }, { name: 'Ghee', quantity: '2 tbsp' }]);
    const bare = valuesFromDetail(recipeDetail({ ingredients: [], steps: [] }));
    expect(bare.ingredients).toHaveLength(1);
    expect(bare.steps).toEqual(['']);
  });
});

describe('server field errors', () => {
  it('maps zod paths onto inputs, merges image / imageUrl, and keeps the rest as readable lines', () => {
    const mapped = mapServerErrors({
      title: ['Recipe title is required'],
      'ingredients.0.name': ['HTML or script content is not allowed here'],
      'steps.2.instruction': ['Step instruction is required'],
      imageUrl: ['imageUrl must be an https URL on an allowed image host (res.cloudinary.com)'],
      image: ['Image must be 4 MB or smaller'],
      _: ['Request body must be multipart/form-data'],
      source: ['Unknown field'],
      _retryAfterSec: ['30'],
    });
    expect(mapped.fields.title).toBe('Recipe title is required');
    expect(mapped.fields['ingredients.0.name']).toMatch(/not allowed/);
    expect(mapped.fields['steps.2.instruction']).toBe('Step instruction is required');
    expect(mapped.fields.image).toContain('allowed image host');
    expect(mapped.fields.image).toContain('4 MB');
    expect(mapped.general).toEqual(['Request body must be multipart/form-data', 'source: Unknown field']);
    expect(mapServerErrors(undefined)).toEqual({ fields: {}, general: [] });
  });
});

describe('display helpers', () => {
  it('formats counts and rupees with Indian digit grouping', () => {
    expect(formatCount(1234567)).toBe('12,34,567');
    expect(formatCount(Number.NaN)).toBe('0');
    expect(formatInr(125000)).toBe('₹1,25,000');
    expect(formatInr(0)).toBe('₹0');
    expect(formatInr(99.5)).toBe('₹99.50');
    expect(formatInr(Number.POSITIVE_INFINITY)).toBe('₹0');
  });

  it('dates: null / garbage fall back, day strings render in UTC', () => {
    expect(formatDate(null)).toBe('-');
    expect(formatDate('nope', 'n/a')).toBe('n/a');
    expect(formatDate('2026-12-01T10:00:00.000Z')).toMatch(/^\d{2} Dec 2026$/);
    expect(formatDateTime('2026-12-01T10:00:00.000Z')).toMatch(/^\d{2} Dec 2026, \d{2}:\d{2}$/);
    expect(formatDateTime(undefined)).toBe('-');
    expect(formatDay('2026-12-01')).toBe('01 Dec');
    expect(formatDay('garbage')).toBe('garbage');
  });

  it('shorten and errorMessage', () => {
    expect(shorten('Basmati Rice')).toBe('Basmati Rice');
    expect(shorten('Extra long ingredient name here', 12)).toMatch(/^.{1,12}…$/);
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage({ message: 'x' }, 'fallback')).toBe('fallback');
    expect(errorMessage(new Error(''), 'fallback')).toBe('fallback');
  });

  it('safeImageSrc passes https URLs and app-relative paths, nothing else', () => {
    expect(safeImageSrc(IMG)).toBe(IMG);
    expect(safeImageSrc('/images/dal.jpg')).toBe('/images/dal.jpg');
    for (const bad of ['javascript:alert(1)', 'data:image/svg+xml,<svg onload=alert(1)>', 'http://images.pexels.com/a.jpg', '//evil.example/a.jpg', '/\\evil.example', 'https://u:p@images.pexels.com/a.jpg', 'x" onerror="alert(1)', '', '   ', null, undefined]) {
      expect(safeImageSrc(bad as string | null | undefined), String(bad)).toBeUndefined();
    }
  });
});

describe('API client (what the browser asks the server)', () => {
  beforeEach(() => api.apiFetch.mockClear());
  const last = () => api.apiFetch.mock.calls.at(-1) as unknown as [string, Record<string, unknown>?];

  it('reads', async () => {
    await fetchAdminOverview();
    expect(last()).toEqual(['/admin/overview']);
    await fetchAdminUsers({ search: 'asha', status: 'blocked', page: 2 });
    expect(last()).toEqual(['/admin/users', { query: { search: 'asha', status: 'blocked', page: 2, limit: 10 } }]);
    await fetchAdminRecipes({ search: '', category: 'Dinner', page: 1 });
    expect(last()).toEqual(['/admin/recipes', { query: { search: '', category: 'Dinner', page: 1, limit: 10 } }]);
    await fetchAdminRecipe('abc');
    expect(last()).toEqual(['/admin/recipes/abc']);
    await fetchCartAnalytics(90);
    expect(last()).toEqual(['/admin/cart-analytics', { query: { days: 90 } }]);
  });

  it('writes: PATCH / DELETE users, multipart POST / PUT / DELETE recipes; ids are URL-encoded', async () => {
    await setUserBlocked('u1', true);
    expect(last()).toEqual(['/admin/users/u1', { method: 'PATCH', body: { blocked: true } }]);
    await deleteAdminUser('u1');
    expect(last()).toEqual(['/admin/users/u1', { method: 'DELETE' }]);
    const form = new FormData();
    await createAdminRecipe(form);
    expect(last()).toEqual(['/admin/recipes', { method: 'POST', formData: form }]);
    await updateAdminRecipe('r1', form);
    expect(last()).toEqual(['/admin/recipes/r1', { method: 'PUT', formData: form }]);
    await deleteAdminRecipe('r1');
    expect(last()).toEqual(['/admin/recipes/r1', { method: 'DELETE' }]);
    await deleteAdminUser('../../auth/me?x=1#');
    expect(last()[0]).toBe('/admin/users/..%2F..%2Fauth%2Fme%3Fx%3D1%23');
  });

  it('cache keys are arrays starting with their prefix, so one matcher refreshes every page / filter variant', () => {
    expect(adminKeys.overview()).toEqual(['admin-overview']);
    expect(adminKeys.users({ search: 'a', status: 'all', page: 3 })).toEqual(['admin-users', 'a', 'all', 3]);
    expect(adminKeys.recipes({ search: '', category: 'Lunch', page: 1 })[0]).toBe('admin-recipes');
    expect(adminKeys.recipe('x')).toEqual(['admin-recipe', 'x']);
    expect(adminKeys.cart(30)).toEqual(['admin-cart', 30]);
  });
});
