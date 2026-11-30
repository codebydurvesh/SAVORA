/**
 * Safe-for-me recipe filter: turns a dietary profile into a MongoDB filter for the `Recipe` collection.
 *
 * ## Usage (Phase D wiring of `GET /api/recipes?safeFor=me`)
 *   import { getSafeFilterForUser } from '@/features/dietary/server/queries';
 *   // after building the normal list filter `query`, with `user` from apiHandler({ auth: 'optional' }):
 *   if (q.safeFor === 'me' && user) {
 *     const safe = await getSafeFilterForUser(user.id);        // null for a pristine profile (nothing to filter)
 *     if (safe) filter = { $and: [query, safe] };
 *   }
 * and on the page render `<HideUnsafeToggle value={hide} onChange={setHide} />` (see components/HideUnsafeToggle.tsx),
 * appending `safeFor=me` to the list query while it is on.
 *
 * ## What is pushed into the query (pure function, no DB access)
 *   allergens   `{ allergens: { $exists: true, $nin: [...] } }`   `$exists` matters: `$nin` alone also matches documents
 *               that LACK the field, so a legacy / un-analysed recipe would be listed as "safe".
 *   diet        `{ dietTags: { $all: [dietType] } }`             tags are upward-closed (ARCHITECTURE 7b)
 *   dislikes    `{ ingredients: { $not: { $elemMatch: { name: { $regex: '\\b(?:a|b)', $options: 'i' } } } } }` (escaped)
 * Intolerances are SOFT and only join the allergen list with `strictIntolerances`. The stored tags are conservative
 * (confidence >= 0.4) and callers should still re-verify each returned page with `analyzeRecipe` (see queries.ts).
 */
import type { AllergenId, DietId } from '@/lib/food/types';
import { INTOLERANCES } from '../data/allergen-meta';
import type { ProfileDTO } from '../types';
import { escapeRegExp, normalize } from './matching';

export interface SafeFilterOptions {
  /** treat intolerances as hard filters */
  strictIntolerances?: boolean;
  /** use this diet instead of the profile's (what-if, not saved) */
  dietOverride?: DietId | 'none';
}

export interface SafeFilter {
  /** null when the profile carries nothing to filter on */
  filter: Record<string, unknown> | null;
  pushdown: { allergens: AllergenId[]; dietTags: DietId[]; dislikes: string[] };
}

const MAX_DISLIKES = 30;

/** Allergens implied by the profile's intolerances (lactose -> milk ...). */
export function intoleranceAllergens(intolerances: string[]): AllergenId[] {
  const out = new Set<AllergenId>();
  for (const raw of intolerances) {
    const v = normalize(raw);
    const def = INTOLERANCES.find((i) => normalize(i.id) === v || i.aliases.some((a) => normalize(a) === v));
    for (const a of def?.allergens ?? []) out.add(a);
  }
  return Array.from(out);
}

export function buildSafeRecipeFilter(profile: ProfileDTO | null | undefined, opts: SafeFilterOptions = {}): SafeFilter {
  const pushdown: SafeFilter['pushdown'] = { allergens: [], dietTags: [], dislikes: [] };
  if (!profile) return { filter: null, pushdown };

  const allergens = new Set<AllergenId>(profile.allergens ?? []);
  if (opts.strictIntolerances) for (const a of intoleranceAllergens(profile.intolerances ?? [])) allergens.add(a);
  pushdown.allergens = Array.from(allergens);

  const diet = opts.dietOverride ?? profile.dietType;
  if (diet && diet !== 'none') pushdown.dietTags = [diet];

  pushdown.dislikes = (profile.dislikedIngredients ?? [])
    .map((d) => d.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, MAX_DISLIKES);

  const and: Record<string, unknown>[] = [];
  if (pushdown.allergens.length) and.push({ allergens: { $exists: true, $nin: pushdown.allergens } });
  if (pushdown.dietTags.length) and.push({ dietTags: { $all: pushdown.dietTags } });
  if (pushdown.dislikes.length) {
    const source = `\\b(?:${pushdown.dislikes.map(escapeRegExp).join('|')})`;
    and.push({ ingredients: { $not: { $elemMatch: { name: { $regex: source, $options: 'i' } } } } });
  }
  return { filter: and.length ? { $and: and } : null, pushdown };
}
