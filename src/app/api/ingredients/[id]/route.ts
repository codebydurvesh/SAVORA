import { ApiError, apiHandler, isValidObjectId } from '@/lib/api';
import { Ingredient } from '@/models/Ingredient';

export const runtime = 'nodejs';

/** GET /api/ingredients/:id */
export const GET = apiHandler<{ id: string }>(async (_req, { params }) => {
  const { id } = params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid ingredient ID format');

  const ingredient = await Ingredient.findById(id);
  if (!ingredient) throw new ApiError(404, 'Ingredient not found');

  return { ingredient };
});
