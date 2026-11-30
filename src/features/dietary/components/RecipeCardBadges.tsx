'use client';

import { Check, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import type { RecipeDTO } from '@/types/recipe';
import { ALLERGEN_META } from '../data/allergen-meta';
import { quickBadge } from '../lib/quick-badge';
import { AllergenIcon } from './ui';

/**
 * Badges on every recipe card: up to 4 allergen icons plus one status chip ("Safe for you" / "Contains peanuts" / "Not vegan").
 * Pure and instant: it reads `recipe.allergens`, `recipe.dietTags` and `useAuth().user.profile`, no request per card and no
 * food-library code in the bundle. Guests and users with an empty profile only see the icons.
 */
export default function RecipeCardBadges({ recipe }: { recipe: RecipeDTO }) {
  const { user } = useAuth();
  const badge = quickBadge(recipe, user?.profile);
  if (badge.icons.length === 0 && badge.status.kind === 'none') return null;

  const { status } = badge;
  const tone = status.kind === 'contains' ? 'bg-red-50 text-red-700' : status.kind === 'diet' ? 'bg-amber-50 text-amber-800' : 'bg-savora-green-50 text-savora-green-700';
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="dietary-badges">
      {badge.icons.length > 0 && (
        <span className="inline-flex items-center gap-0.5 text-sm" title={`Contains: ${(recipe.allergens ?? []).map((a) => ALLERGEN_META[a].label).join(', ')}`}>
          {badge.icons.map((id) => (
            <AllergenIcon key={id} id={id} />
          ))}
          {badge.more > 0 && <span className="ml-0.5 text-[11px] text-savora-brown-400">+{badge.more}</span>}
        </span>
      )}
      {status.kind !== 'none' && (
        <span
          className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium', tone)}
          title="Based on your allergens and diet. Open the recipe for the full check."
        >
          {status.kind === 'safe' ? <Check className="h-3 w-3" aria-hidden /> : <ShieldAlert className="h-3 w-3" aria-hidden />}
          {status.label}
        </span>
      )}
    </div>
  );
}
