import { Types } from 'mongoose';
import { outgoing } from '@/features/substitutions/lib/graph';
import { SubstitutionFeedback } from '@/models/SubstitutionFeedback';
import type { SeedContext, SeedModule } from '../types';

/**
 * Substitutions seed (order 35): community votes ONLY (no Recipe documents are created here).
 * Synthetic voters have fixed ObjectIds (`5eed...`, not real users) so the run is idempotent (upsert per voter + edge)
 * and the "popular swaps" / community ranking have something to show. The demo user (vegetarian, peanut allergy,
 * lactose intolerant) gets a few votes of their own that fit their profile.
 */
const VOTER_COUNT = 8;
const voterId = (i: number) => new Types.ObjectId(`5eed${'0'.repeat(18)}${i.toString(16).padStart(2, '0')}`);

/** from, to, upvotes (from synthetic voters), downvotes */
const EDGES: [string, string, number, number][] = [
  ['egg', 'flax-egg', 6, 1],
  ['buttermilk', 'milk-lemon', 7, 0],
  ['butter', 'ghee', 5, 1],
  ['milk', 'oat-milk', 6, 1],
  ['milk', 'soy-milk', 5, 2],
  ['cream', 'coconut-cream', 6, 0],
  ['sugar', 'jaggery', 5, 1],
  ['paneer', 'tofu', 4, 1],
  ['garlic', 'asafoetida', 4, 0],
  ['soy-sauce', 'tamari', 5, 0],
  ['peanut-butter', 'sunflower-butter', 4, 0],
  ['all-purpose-flour', 'whole-wheat-flour', 4, 2],
  ['butter', 'applesauce', 2, 4],
];

const DEMO_VOTES: [string, string, 1 | -1][] = [
  ['milk', 'soy-milk', 1],
  ['buttermilk', 'milk-lemon', 1],
  ['cream', 'coconut-cream', 1],
  ['garlic', 'asafoetida', 1],
  ['butter', 'applesauce', -1],
];

export const substitutionsSeedModule: SeedModule = {
  name: 'substitutions',
  order: 35,

  async run(ctx: SeedContext): Promise<string> {
    const ops: Parameters<typeof SubstitutionFeedback.bulkWrite>[0] = [];
    const push = (user: Types.ObjectId, from: string, to: string, vote: 1 | -1) => {
      ops.push({
        updateOne: {
          filter: { user, from, to },
          update: { $set: { vote, context: 'any' } },
          upsert: true,
        },
      });
    };

    for (const [from, to, up, down] of EDGES) {
      if (!outgoing(from).some((e) => e.to === to)) {
        ctx.log(`  skipped unknown edge ${from} -> ${to}`);
        continue;
      }
      for (let i = 0; i < Math.min(up + down, VOTER_COUNT); i++) push(voterId(i), from, to, i < up ? 1 : -1);
    }

    let demoVotes = 0;
    if (ctx.users.demo) {
      for (const [from, to, vote] of DEMO_VOTES) {
        if (!outgoing(from).some((e) => e.to === to)) continue;
        push(ctx.users.demo._id, from, to, vote);
        demoVotes++;
      }
    } else {
      ctx.log('  skipped: no demo user (synthetic votes only)');
    }

    if (ops.length === 0) return 'nothing to seed';
    const res = await SubstitutionFeedback.bulkWrite(ops, { ordered: false });
    return `${ops.length} votes (${res.upsertedCount} new, ${demoVotes} from the demo user)`;
  },
};

export default substitutionsSeedModule;
