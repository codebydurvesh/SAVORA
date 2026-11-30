import { apiHandler } from '@/lib/api';
import { toScanSummary } from '@/features/dietary/server/scan';
import { DietaryScan } from '@/models/DietaryScan';

export const runtime = 'nodejs';

/** GET /api/dietary/scans - the caller's 20 most recent label scans (no full text). */
export const GET = apiHandler(
  async (_req, { user }) => {
    const docs = await DietaryScan.find({ user: user!.id }).sort({ updatedAt: -1 }).limit(20).lean();
    return docs.map(toScanSummary);
  },
  { auth: 'required', rateLimit: { key: 'dietary:scans', limit: 60, windowSec: 60 } }
);
