import { ApiError, apiHandler, isValidObjectId, parseBody } from '@/lib/api';
import { recomputeNutrients, toLogEntry } from '@/features/nutrition/lib/server/log-service';
import { logPatch } from '@/features/nutrition/lib/schemas';
import { NutritionLog } from '@/models/NutritionLog';

export const runtime = 'nodejs';

/** PATCH /api/nutrition/log/:id - change the portion and / or the meal (owner only). Nutrients are recomputed from the stored basis. */
export const PATCH = apiHandler<{ id: string }>(
  async (req, { params, user }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(404, 'Entry not found');
    const body = await parseBody(req, logPatch);
    const doc = await NutritionLog.findOne({ _id: params.id, user: user!.id });
    if (!doc) throw new ApiError(404, 'Entry not found');

    if (body.amount !== undefined) {
      const max = doc.portion.unit === 'g' ? 5000 : 20;
      const min = doc.portion.unit === 'g' ? 1 : 0.25;
      if (body.amount < min || body.amount > max) {
        throw new ApiError(400, `Portion must be between ${min} and ${max}`, { amount: [`Between ${min} and ${max}`] });
      }
      doc.portion.amount = body.amount;
      doc.nutrients = recomputeNutrients(doc.basis, doc.portion);
      doc.markModified('nutrients');
    }
    if (body.meal) doc.meal = body.meal;
    await doc.save();
    return toLogEntry(doc.toObject());
  },
  { auth: 'required', rateLimit: { key: 'nutrition:logw', limit: 60, windowSec: 60 } }
);

/** DELETE /api/nutrition/log/:id (owner only). */
export const DELETE = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(404, 'Entry not found');
    const res = await NutritionLog.deleteOne({ _id: params.id, user: user!.id });
    if (res.deletedCount === 0) throw new ApiError(404, 'Entry not found');
    return { deleted: true };
  },
  { auth: 'required', rateLimit: { key: 'nutrition:logw', limit: 60, windowSec: 60 } }
);
