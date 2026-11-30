import { ApiError, apiHandler, isValidObjectId } from '@/lib/api';
import { DietaryScan } from '@/models/DietaryScan';

export const runtime = 'nodejs';

/** GET /api/dietary/scans/:id - the saved label text (to re-scan it). 404 unless it belongs to the caller. */
export const GET = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(404, 'Scan not found');
    const doc = await DietaryScan.findOne({ _id: params.id, user: user!.id }).select('text').lean();
    if (!doc) throw new ApiError(404, 'Scan not found');
    return { _id: String(doc._id), text: doc.text };
  },
  { auth: 'required', rateLimit: { key: 'dietary:scans', limit: 60, windowSec: 60 } }
);

/** DELETE /api/dietary/scans/:id - owner only (another user's id is a 404). */
export const DELETE = apiHandler<{ id: string }>(
  async (_req, { params, user }) => {
    if (!isValidObjectId(params.id)) throw new ApiError(404, 'Scan not found');
    const res = await DietaryScan.deleteOne({ _id: params.id, user: user!.id });
    if (res.deletedCount === 0) throw new ApiError(404, 'Scan not found');
    return { deleted: true };
  },
  { auth: 'required', rateLimit: { key: 'dietary:scans-w', limit: 30, windowSec: 60 } }
);
