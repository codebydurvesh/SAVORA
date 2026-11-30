import { apiHandler, parseBody } from '@/lib/api';
import { ProfilePatchSchema } from '@/features/dietary/lib/profile';
import { loadProfile, saveProfile } from '@/features/dietary/server/queries';

export const runtime = 'nodejs';

/** GET /api/dietary/profile - the bare `UserProfile` (defaults filled in for legacy users). */
export const GET = apiHandler(async (_req, { user }) => loadProfile(user!.id), {
  auth: 'required',
  rateLimit: { key: 'dietary:profile', limit: 60, windowSec: 60 },
});

/**
 * PUT /api/dietary/profile - partial update of ANY ARCHITECTURE section 5 profile field (`.strict()`: unknown keys such as
 * `role` are a 400). Dotted-path `$set` / `$unset` only; returns the bare merged profile.
 */
export const PUT = apiHandler(
  async (req, { user }) => {
    const patch = await parseBody(req, ProfilePatchSchema);
    return saveProfile(user!.id, patch);
  },
  { auth: 'required', rateLimit: { key: 'dietary:profile-w', limit: 30, windowSec: 60 } }
);
