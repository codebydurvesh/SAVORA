import { apiHandler, parseBody } from '@/lib/api';
import { RL_GENERATE } from '@/features/shopping-list/server/http';
import { addRecipesSchema } from '@/features/shopping-list/server/schemas';
import { addRecipesToList, assertId } from '@/features/shopping-list/server/service';

export const runtime = 'nodejs';

/** POST /api/shopping-lists/[id]/add-recipes - merge recipes into an existing list (by food, not by line). */
export const POST = apiHandler<{ id: string }>(
  async (req, { user, params }) => {
    assertId(params.id);
    return addRecipesToList(user!.id, params.id, await parseBody(req, addRecipesSchema));
  },
  { auth: 'required', rateLimit: RL_GENERATE }
);
