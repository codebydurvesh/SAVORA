import { apiHandler, parseQuery } from '@/lib/api';
import { forYouQuerySchema } from '@/features/recommendations/schemas';
import { onboardingPicks, recommend } from '@/features/recommendations/lib/recommender';
import { getModel, loadUserSignals } from '@/features/recommendations/server/loader';
import type { ForYouResponse } from '@/features/recommendations/types';

export const runtime = 'nodejs';

/**
 * GET /api/recommendations/for-you - hybrid recommendations (deterministic rules, no AI call).
 * Anonymous visitors always get the trending preset without constraints.
 */
export const GET = apiHandler(
  async (req, { user }): Promise<ForYouResponse> => {
    const q = parseQuery(req, forYouQuerySchema);
    const now = Date.now();
    const [model, signals] = await Promise.all([getModel(now), user ? loadUserSignals(user.id, now) : Promise.resolve(null)]);
    const res = recommend(model, signals, {
      mode: q.mode,
      limit: q.limit,
      category: q.category,
      maxMinutes: q.maxMinutes,
      now,
    });
    const body: ForYouResponse = { items: res.items, meta: res.meta };
    if (signals && res.meta.tier === 'cold' && q.mode === 'balanced') {
      body.onboarding = onboardingPicks(model, signals.profile, 8, now);
    }
    return body;
  },
  { auth: 'optional', rateLimit: { key: 'recommendations:read', limit: 60, windowSec: 60 } }
);
