/** Writes implicit-feedback events (race-safe dedupe via the partial unique index). */
import { Recipe } from '@/models/Recipe';
import { RecipeInteraction } from '@/models/RecipeInteraction';
import type { InteractionEventInput } from '../schemas';
import type { InteractionType } from '../types';

const HALF_HOUR = 30 * 60_000;
const SIX_HOURS = 6 * 3_600_000;

/** Bucket key: views 30 min, cook 6 h (a button-mash and cook-mode finish count once), like/save/dismiss per UTC day. */
export function dedupeKeyFor(type: InteractionType, at: number): string {
  if (type === 'view') return `v${Math.floor(at / HALF_HOUR)}`;
  if (type === 'cook') return `c${Math.floor(at / SIX_HOURS)}`;
  return `d${new Date(at).toISOString().slice(0, 10)}`;
}

export async function logInteractions(
  userId: string,
  events: InteractionEventInput[],
  now = Date.now()
): Promise<{ logged: number; skipped: number }> {
  const ids = [...new Set(events.map((e) => e.recipeId))];
  const existing = new Set((await Recipe.find({ _id: { $in: ids } }).select('_id').lean()).map((r) => String(r._id)));
  let logged = 0;
  let skipped = 0;
  for (const e of events) {
    if (!existing.has(e.recipeId)) {
      skipped++;
      continue;
    }
    try {
      await RecipeInteraction.create({
        user: userId,
        recipe: e.recipeId,
        type: e.type,
        source: e.source ?? 'detail',
        ...(e.dwellMs !== undefined ? { dwellMs: e.dwellMs } : {}),
        dedupeKey: dedupeKeyFor(e.type, now),
      });
      logged++;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) skipped++;
      else throw err;
    }
  }
  return { logged, skipped };
}

/** Undo "Not interested": removes the user's dismiss events for a recipe. */
export async function undoDismiss(userId: string, recipeId: string): Promise<number> {
  const res = await RecipeInteraction.deleteMany({ user: userId, recipe: recipeId, type: 'dismiss' });
  return res.deletedCount ?? 0;
}
