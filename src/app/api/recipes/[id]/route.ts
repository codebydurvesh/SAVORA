import { ApiError, apiHandler, isValidObjectId, ok } from '@/lib/api';
import { deleteImage } from '@/lib/cloudinary';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

/** GET /api/recipes/:id */
export const GET = apiHandler<{ id: string }>(async (_req, { params }) => {
  const { id } = params;
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid recipe ID format');

  const recipe = await Recipe.findById(id).populate('author', 'name').populate('comments.user', 'name');
  if (!recipe) throw new ApiError(404, 'Recipe not found');

  return { recipe };
});

/** DELETE /api/recipes/:id - the author (or an admin). */
export const DELETE = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    const { id } = params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid recipe ID format');

    const recipe = await Recipe.findById(id);
    if (!recipe) throw new ApiError(404, 'Recipe not found');

    const isAuthor = recipe.author.toString() === user!.id;
    if (!isAuthor && user!.role !== 'admin') {
      throw new ApiError(403, 'Not authorized to delete this recipe');
    }

    // Seeded sample recipes reference external images - only uploaded ones live in Cloudinary.
    if (recipe.image?.publicId && recipe.source !== 'seed') {
      await deleteImage(recipe.image.publicId);
    }

    await Recipe.findByIdAndDelete(id);
    return ok({}, { message: 'Recipe deleted successfully' });
  },
  { auth: 'required' }
);
