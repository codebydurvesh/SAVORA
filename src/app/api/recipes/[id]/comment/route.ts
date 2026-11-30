import { z } from 'zod';
import { ApiError, apiHandler, isValidObjectId, ok, parseBody } from '@/lib/api';
import { Recipe } from '@/models/Recipe';

export const runtime = 'nodejs';

const commentSchema = z
  .object({
    text: z
      .string({ required_error: 'Comment text is required' })
      .trim()
      .min(1, 'Comment text is required')
      .max(500, 'Comment cannot exceed 500 characters'),
  })
  .strict();

/** POST /api/recipes/:id/comment */
export const POST = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    const { id } = params;
    if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid recipe ID format');

    const { text } = await parseBody(req, commentSchema);

    const recipe = await Recipe.findById(id);
    if (!recipe) throw new ApiError(404, 'Recipe not found');

    recipe.comments.push({ user: user!.id as never, text });
    await recipe.save();
    await recipe.populate('comments.user', 'name');

    return ok({ comments: recipe.comments }, { status: 201, message: 'Comment added' });
  },
  { auth: 'required', rateLimit: { key: 'recipes:comment', limit: 20, windowSec: 60 } }
);
