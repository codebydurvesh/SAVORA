import { z } from 'zod';
import {
  ApiError,
  apiHandler,
  escapeRegex,
  ok,
  parseQuery,
  readFormData,
} from '@/lib/api';
import { INGREDIENT_CATEGORIES } from '@/lib/constants';
import { deleteImage, uploadImage } from '@/lib/cloudinary';
import { isPlainText, NO_MARKUP_MESSAGE } from '@/lib/security/markup';
import { parseFormFields } from '@/lib/security/markup-guard';
import { Ingredient } from '@/models/Ingredient';

export const runtime = 'nodejs';

const listQuerySchema = z.object({
  category: z.enum(INGREDIENT_CATEGORIES).optional(),
  search: z.string().trim().max(100).optional(),
});

/** GET /api/ingredients - the store catalogue. */
export const GET = apiHandler(async (req) => {
  const q = parseQuery(req, listQuerySchema);
  const query: Record<string, unknown> = {};
  if (q.category) query.category = q.category;
  if (q.search) query.name = { $regex: escapeRegex(q.search), $options: 'i' };

  const ingredients = await Ingredient.find(query).sort({ name: 1 });
  return { ingredients };
});

/** Multipart bodies skip the body WAF, so the free-text fields are checked for markup here (stored XSS). */
const createSchema = z.object({
  name: z
    .string({ required_error: 'Ingredient name is required' })
    .trim()
    .min(1, 'Ingredient name is required')
    .max(80)
    .refine(isPlainText, NO_MARKUP_MESSAGE),
  category: z.enum(INGREDIENT_CATEGORIES).default('Other'),
  unit: z.string().trim().min(1).max(30).refine(isPlainText, NO_MARKUP_MESSAGE).default('grams'),
  pricePerUnit: z.coerce.number({ invalid_type_error: 'Price must be a number' }).min(0, 'Price cannot be negative').max(1_000_000),
  stock: z.coerce.number().int().min(0).max(1_000_000).default(100),
  description: z.string().trim().max(200).refine(isPlainText, NO_MARKUP_MESSAGE).optional(),
  imageUrl: z.string().trim().url('imageUrl must be a valid URL').max(1000).refine((u) => u.startsWith('https://'), 'imageUrl must use https').optional(),
});

/** POST /api/ingredients - admin only. multipart/form-data with an `image` file OR an `imageUrl` field. */
export const POST = apiHandler(
  async (req, { user, ip, requestId }) => {
    const form = await readFormData(req);

    const fields: Record<string, unknown> = {};
    for (const [key, value] of form.entries()) {
      if (key !== 'image' && typeof value === 'string' && value !== '') fields[key] = value;
    }
    const input = await parseFormFields(fields, createSchema, {
      ip,
      path: '/api/ingredients',
      userId: user!.id,
      userAgent: req.headers.get('user-agent') ?? undefined,
      requestId,
    });

    const file = form.get('image');
    const hasFile = file instanceof File && file.size > 0;
    if (!hasFile && !input.imageUrl) {
      throw new ApiError(400, 'Please provide an image or an imageUrl', { image: ['Ingredient image is required'] });
    }

    const exists = await Ingredient.exists({ name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' } });
    if (exists) throw new ApiError(400, 'Ingredient already exists');

    const uploaded = hasFile ? await uploadImage(file as File, { folder: 'savora/ingredients' }) : null;
    try {
      const ingredient = await Ingredient.create({
        name: input.name,
        image: uploaded ? { url: uploaded.url, publicId: uploaded.publicId } : { url: input.imageUrl },
        category: input.category,
        unit: input.unit,
        pricePerUnit: input.pricePerUnit,
        stock: input.stock,
        description: input.description,
      });
      return ok({ ingredient }, { status: 201, message: 'Ingredient created successfully' });
    } catch (err) {
      if (uploaded) await deleteImage(uploaded.publicId);
      throw err;
    }
  },
  { auth: 'admin', rateLimit: { key: 'ingredients:create', limit: 20, windowSec: 60 } }
);
