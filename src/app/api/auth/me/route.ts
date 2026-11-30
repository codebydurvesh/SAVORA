import { ApiError, apiHandler } from '@/lib/api';
import { toAuthUser } from '@/lib/auth';
import { User } from '@/models/User';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = apiHandler(
  async (_req, { user }) => {
    const doc = await User.findById(user!.id).lean();
    if (!doc) throw new ApiError(401, 'Authentication required');
    return { user: toAuthUser(doc) };
  },
  { auth: 'required' }
);
