import { apiHandler, ok, parseQuery } from '@/lib/api';
import { createRecipeFromRequest, listAdminRecipes } from '@/features/admin/server/recipes';
import { recipeListQuerySchema } from '@/features/admin/server/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/admin/recipes?search&category&page&limit - newest first. Admin only. */
export const GET = apiHandler(async (req) => listAdminRecipes(parseQuery(req, recipeListQuerySchema)), {
  auth: 'admin',
  rateLimit: { key: 'admin:recipes:list', limit: 60, windowSec: 60 },
});

/**
 * POST /api/admin/recipes - multipart/form-data with an `image` file OR an https `imageUrl` on an allowed image host.
 * The recipe is authored by the admin (`source: 'user'`). Admin only.
 */
export const POST = apiHandler(
  async (req, { user, ip, requestId }) => {
    const recipe = await createRecipeFromRequest(req, { admin: user!, ip, requestId, userAgent: req.headers.get('user-agent') ?? undefined });
    return ok({ recipe }, { status: 201, message: 'Recipe created successfully' });
  },
  { auth: 'admin', rateLimit: { key: 'admin:recipes:create', limit: 30, windowSec: 60 } }
);
