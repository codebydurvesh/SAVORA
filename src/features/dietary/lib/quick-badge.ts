/**
 * Quick recipe-card badge: pure, O(|allergens|), no network and NO runtime import of the food library (client bundle).
 * It only looks at the stored tags (`recipe.allergens`, `recipe.dietTags`) and the profile's allergens and diet.
 */
import { ALLERGEN_META, DIET_META } from '../data/allergen-meta';
import type { AllergenId, DietId, ProfileDTO } from '../types';
import { hasConstraints } from './profile';

export interface QuickBadge {
  /** allergen icons to show (first 4) */
  icons: AllergenId[];
  /** how many more allergens exist beyond the icons */
  more: number;
  status: { kind: 'safe' | 'contains' | 'diet' | 'none'; label: string; allergens?: AllergenId[] };
}

export function quickBadge(
  recipe: { allergens?: AllergenId[] | null; dietTags?: DietId[] | null },
  profile: Partial<ProfileDTO> | null | undefined
): QuickBadge {
  const all = recipe.allergens ?? [];
  const icons = all.slice(0, 4);
  const more = Math.max(0, all.length - icons.length);
  // Recipes that were never analysed (no tag arrays at all) cannot be judged.
  if (!recipe.allergens || !hasConstraints(profile)) return { icons, more, status: { kind: 'none', label: '' } };

  const mine = new Set(profile?.allergens ?? []);
  const hits = all.filter((a) => mine.has(a));
  if (hits.length) {
    const names = hits.slice(0, 2).map((a) => ALLERGEN_META[a].label.toLowerCase());
    return { icons, more, status: { kind: 'contains', label: `Contains ${names.join(', ')}${hits.length > 2 ? ` +${hits.length - 2}` : ''}`, allergens: hits } };
  }
  const diet = profile?.dietType;
  if (diet && diet !== 'none' && !(recipe.dietTags ?? []).includes(diet)) {
    return { icons, more, status: { kind: 'diet', label: `Not ${DIET_META[diet].label.toLowerCase()}` } };
  }
  return { icons, more, status: { kind: 'safe', label: 'Safe for you' } };
}
