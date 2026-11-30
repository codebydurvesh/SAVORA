import { ApiError, apiHandler, parseBody } from '@/lib/api';
import { feedbackBodySchema } from '@/features/substitutions/lib/schemas';
import { getNode, outgoing } from '@/features/substitutions/lib/graph';
import { SubstitutionFeedback } from '@/models/SubstitutionFeedback';

export const runtime = 'nodejs';

/** POST /api/substitutions/feedback { from, to, vote: 1 | -1 | 0 } - one vote per user per graph edge (0 removes it). */
export const POST = apiHandler(
  async (req, { user }) => {
    const body = await parseBody(req, feedbackBodySchema);
    if (!getNode(body.from) || !getNode(body.to) || !outgoing(body.from).some((e) => e.to === body.to)) {
      throw new ApiError(400, 'Votes can only be cast on known substitutions', { to: ['Unknown substitution'] });
    }
    const filter = { user: user!.id, from: body.from, to: body.to };
    if (body.vote === 0) {
      await SubstitutionFeedback.deleteOne(filter);
    } else {
      await SubstitutionFeedback.findOneAndUpdate(
        filter,
        { $set: { vote: body.vote, context: body.context } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }
    const [up, down] = await Promise.all([
      SubstitutionFeedback.countDocuments({ from: body.from, to: body.to, vote: 1 }),
      SubstitutionFeedback.countDocuments({ from: body.from, to: body.to, vote: -1 }),
    ]);
    return { up, down, mine: body.vote === 0 ? null : body.vote };
  },
  { auth: 'required', rateLimit: { key: 'subs:vote', limit: 30, windowSec: 60 } }
);
