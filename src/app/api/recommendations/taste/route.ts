import { apiHandler } from '@/lib/api';
import { tasteSummary } from '@/features/recommendations/lib/taste';
import { getModel, loadUserSignals } from '@/features/recommendations/server/loader';
import type { TasteSummary } from '@/features/recommendations/types';

export const runtime = 'nodejs';

/** GET /api/recommendations/taste - "Taste DNA": what the recommender has learned about you. */
export const GET = apiHandler(
  async (_req, { user }): Promise<TasteSummary> => {
    const now = Date.now();
    const [model, signals] = await Promise.all([getModel(now), loadUserSignals(user!.id, now)]);
    return tasteSummary(model, signals, now);
  },
  { auth: 'required', rateLimit: { key: 'recommendations:read', limit: 60, windowSec: 60 } }
);
