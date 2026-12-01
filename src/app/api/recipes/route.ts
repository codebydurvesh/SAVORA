import { z } from 'zod';
import {
  ApiError,
  apiHandler,
  escapeRegex,
  isValidObjectId,
  jsonField,
  ok,
  parseQuery,
  readFormData,
} from '@/lib/api';
import {
  RECIPE_CATEGORIES,
  RECIPE_DIET_TYPES,
  RECIPE_DIFFICULTIES,
  RECIPE_SOURCES,
} from '@/lib/constants';
import { deleteImage, uploadImage } from '@/lib/cloudinary';
import { getSafeFilterForUser } from '@/features/dietary/server/queries';
import { enrichRecipe } from '@/lib/food';
import { isPlainText, NO_MARKUP_MESSAGE } from '@/lib/security/markup';
import { parseFormFields } from '@/lib/security/markup-guard';
import { assertSafeImage } from '@/lib/security/upload';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

const listQuerySchema = z.object({
  category: z.enum(RECIPE_CATEGORIES).optional(),
  dietType: z.enum(RECIPE_DIET_TYPES).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  /** comma separated recipe ids (used by the Favorites page) */
  ids: z.string().max(3000).optional(),
  author: z.string().refine(isValidObjectId, 'Invalid author id').optional(),
  source: z.enum(RECIPE_SOURCES).optional(),
  cuisine: z.string().trim().max(60).optional(),
  /** `me` hides recipes that are unsafe for the signed-in user's dietary profile (ignored for guests) */
  safeFor: z.enum(['me']).optional(),
});

/**
 * GET /api/recipes - list with filters, search and pagination (full documents, nothing projected away).
 * Public; with a valid session `?safeFor=me` also applies the user's dietary profile (allergens, diet, dislikes).
 */
export const GET = apiHandler(async (req, { user }) => {
  const q = parseQuery(req, listQuerySchema);

  let query: Record<string, unknown> = {};
  if (q.category) query.category = q.category;
  if (q.dietType) query.dietType = q.dietType;
  if (q.source) query.source = q.source;
  if (q.author) query.author = q.author;
  if (q.cuisine) query.cuisine = { $regex: `^${escapeRegex(q.cuisine)}$`, $options: 'i' };
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    query.$or = [{ title: rx }, { description: rx }];
  }

  let limit = q.limit;
  if (q.ids) {
    const ids = [...new Set(q.ids.split(',').map((s) => s.trim()).filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => !isValidObjectId(id))) {
      throw new ApiError(400, 'Invalid ids', { ids: ['Provide up to 100 valid recipe ids'] });
    }
    query._id = { $in: ids };
    limit = Math.max(limit, ids.length);
  }

  // `safeFor=me`: AND the user's dietary-profile filter (null for a pristine profile). Guests: ignored.
  if (q.safeFor === 'me' && user) {
    const safe = await getSafeFilterForUser(user.id);
    if (safe) query = { $and: [query, safe] };
  }

  const skip = (q.page - 1) * limit;
  const [recipes, total] = await Promise.all([
    Recipe.find(query).populate('author', 'name').sort({ createdAt: -1 }).skip(skip).limit(limit),
    Recipe.countDocuments(query),
  ]);

  return {
    recipes,
    pagination: { page: q.page, limit, total, pages: Math.ceil(total / limit) },
  };
}, { auth: 'optional' });

/**
 * Every free-text field of a multipart body goes through `isPlainText`: the body WAF never sees multipart bodies, so
 * this is what keeps markup (stored XSS) out of the database. Plain `<`, `>`, `&` and quotes remain valid.
 */
const ingredientLine = z.object({
  name: z.string().trim().min(1, 'Ingredient name is required').max(100).refine(isPlainText, NO_MARKUP_MESSAGE),
  quantity: z.string().trim().min(1, 'Ingredient quantity is required').max(60).refine(isPlainText, NO_MARKUP_MESSAGE),
});

const stepLine = z.object({
  stepNumber: z.coerce.number().int().min(1).optional(),
  instruction: z.string().trim().min(1, 'Step instruction is required').max(1000).refine(isPlainText, NO_MARKUP_MESSAGE),
});

const tagsField = z.preprocess((v) => {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (t.startsWith('[')) {
    try {
      return JSON.parse(t);
    } catch {
      return v;
    }
  }
  return t ? t.split(',').map((s) => s.trim()) : [];
}, z.array(z.string().trim().min(1).max(30).refine(isPlainText, NO_MARKUP_MESSAGE)).max(20));

const createRecipeSchema = z.object({
  title: z
    .string({ required_error: 'Recipe title is required' })
    .trim()
    .min(1, 'Recipe title is required')
    .max(100)
    .refine(isPlainText, NO_MARKUP_MESSAGE),
  description: z
    .string({ required_error: 'Recipe description is required' })
    .trim()
    .min(1, 'Recipe description is required')
    .max(500)
    .refine(isPlainText, NO_MARKUP_MESSAGE),
  ingredients: jsonField(z.array(ingredientLine).min(1, 'Add at least one ingredient').max(60)),
  steps: jsonField(z.array(stepLine).min(1, 'Add at least one step').max(60)),
  prepTime: z.coerce.number().int().min(0).max(1440).default(0),
  cookTime: z.coerce.number().int().min(0).max(1440).default(0),
  servings: z.coerce.number().int().min(1).max(100).default(1),
  difficulty: z.enum(RECIPE_DIFFICULTIES).default('Medium'),
  category: z.enum(RECIPE_CATEGORIES).default('Lunch'),
  dietType: z.enum(RECIPE_DIET_TYPES).default('Balanced'),
  cuisine: z.string().trim().max(60).refine(isPlainText, NO_MARKUP_MESSAGE).optional(),
  tags: tagsField.optional(),
});

/** POST /api/recipes - multipart/form-data with an `image` file. */
export const POST = apiHandler(
  async (req, { user, ip, requestId }) => {
    const form = await readFormData(req);

    // Text first: the markup check needs no image, and an already-bad request is never scanned or uploaded.
    const fields: Record<string, unknown> = {};
    for (const [key, value] of form.entries()) {
      if (key !== 'image' && typeof value === 'string') fields[key] = value;
    }
    const userAgent = req.headers.get('user-agent') ?? undefined;
    const input = await parseFormFields(fields, createRecipeSchema, { ip, path: '/api/recipes', userId: user!.id, userAgent, requestId });

    const file = form.get('image');
    if (!(file instanceof File) || file.size === 0) {
      throw new ApiError(400, 'Please upload a recipe image', { image: ['Recipe image is required'] });
    }

    // polyglot / embedded-code scan (the Cloudinary helper below checks type, size and magic bytes)
    await assertSafeImage(file, { ip, path: '/api/recipes', userId: user!.id, userAgent });

    const image = await uploadImage(file, { folder: 'savora' });

    // Nutrition / allergens / diet tags / cost. Never block recipe creation if enrichment fails.
    let enrichment: ReturnType<typeof enrichRecipe> | null = null;
    try {
      enrichment = enrichRecipe({ ingredients: input.ingredients, servings: input.servings });
    } catch (err) {
      console.error('[recipes] enrichRecipe failed:', err);
    }

    try {
      const recipe = await Recipe.create({
        title: input.title,
        description: input.description,
        image: { url: image.url, publicId: image.publicId },
        ingredients: enrichment?.ingredients ?? input.ingredients,
        steps: input.steps.map((s, i) => ({ stepNumber: i + 1, instruction: s.instruction })),
        prepTime: input.prepTime,
        cookTime: input.cookTime,
        servings: input.servings,
        difficulty: input.difficulty,
        category: input.category,
        dietType: input.dietType,
        cuisine: input.cuisine,
        tags: input.tags ?? [],
        source: 'user',
        author: user!.id,
        ...(enrichment
          ? {
              nutrition: enrichment.nutrition,
              allergens: enrichment.allergens,
              dietTags: enrichment.dietTags,
              estimatedCost: enrichment.estimatedCost,
            }
          : {}),
      });
      await recipe.populate('author', 'name');
      return ok({ recipe }, { status: 201, message: 'Recipe created successfully' });
    } catch (err) {
      await deleteImage(image.publicId); // do not leave an orphaned upload behind
      throw err;
    }
  },
  { auth: 'required', rateLimit: { key: 'recipes:create', limit: 10, windowSec: 60 } }
);
