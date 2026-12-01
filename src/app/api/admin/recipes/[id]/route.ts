import { apiHandler, ok } from '@/lib/api';
import { deleteAdminRecipe, getAdminRecipeDetail, updateRecipeFromRequest } from '@/features/admin/server/recipes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/admin/recipes/:id - the full recipe for the edit form. Admin only. */
export const GET = apiHandler<{ id: string }>(async (_req, { params }) => ({ recipe: await getAdminRecipeDetail(params.id) }), {
  auth: 'admin',
  rateLimit: { key: 'admin:recipes:detail', limit: 60, windowSec: 60 },
});

/** PUT /api/admin/recipes/:id - multipart partial update (fields sent are replaced, the rest stays). Admin only. */
export const PUT = apiHandler<{ id: string }>(
  async (req, { params, user, ip, requestId }) => {
    const recipe = await updateRecipeFromRequest(req, params.id, {
      admin: user!,
      ip,
      requestId,
      userAgent: req.headers.get('user-agent') ?? undefined,
    });
    return ok({ recipe }, { message: 'Recipe updated successfully' });
  },
  { auth: 'admin', rateLimit: { key: 'admin:recipes:update', limit: 30, windowSec: 60 } }
);

/** DELETE /api/admin/recipes/:id - removes the recipe and its uploaded picture. Admin only. */
export const DELETE = apiHandler<{ id: string }>(
  async (req, { params, user, ip, requestId }) => {
    await deleteAdminRecipe(params.id, { admin: user!, ip, requestId, userAgent: req.headers.get('user-agent') ?? undefined });
    return ok({}, { message: 'Recipe deleted successfully' });
  },
  { auth: 'admin', rateLimit: { key: 'admin:recipes:delete', limit: 30, windowSec: 60 } }
);
