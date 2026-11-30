'use client';

import { Check, ShieldAlert } from 'lucide-react';
import { useMemo } from 'react';
import { detectAllergens } from '@/lib/food';
import { cn } from '@/lib/utils';
import { formatNumber, scaleQuantityText } from '../lib/quantity';
import type { StepIngredientMap } from '../lib/stepIngredients';
import type { AssistantProfile, CookRecipe } from '../types';

/** The checklist key of an ingredient (stable across servings changes). */
export const ingredientKey = (i: number) => `i${i}`;

/**
 * Mise en place: ingredients scaled to the chosen servings, ordered by the step that first needs them, with "seasoning / finishing" last.
 * Ingredients that match the user's allergens carry a warning chip. `highlight` marks the ones the current step uses.
 */
export default function IngredientChecklist({
  recipe,
  factor,
  checked,
  onToggle,
  onCheckAll,
  links,
  profile,
  highlight,
}: {
  recipe: CookRecipe;
  factor: number;
  checked: string[];
  onToggle: (key: string) => void;
  onCheckAll?: (keys: string[]) => void;
  links: StepIngredientMap;
  profile?: AssistantProfile | null;
  highlight?: number[];
}) {
  const rows = useMemo(() => {
    const mine = new Set((profile?.allergens ?? []).map((a) => a.toLowerCase()));
    return recipe.ingredients
      .map((ing, i) => {
        const scaled = scaleQuantityText(ing.quantity, factor);
        let conflicts: string[] = [];
        if (mine.size) {
          try {
            conflicts = detectAllergens([ing.name]).allergens.filter((a) => mine.has(a.toLowerCase()));
          } catch {
            conflicts = [];
          }
        }
        const grams = ing.grams ? Math.round(ing.grams * factor) : null;
        return { i, ing, quantity: scaled.text, grams, conflicts, first: links.firstUse[i] };
      })
      .sort((a, b) => (a.first ?? 999) - (b.first ?? 999) || a.i - b.i);
  }, [recipe.ingredients, factor, links.firstUse, profile?.allergens]);

  const keys = rows.map((r) => ingredientKey(r.i));
  const done = keys.filter((k) => checked.includes(k)).length;
  const firstSeasoning = rows.findIndex((r) => r.first === null);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Mise en place</h3>
        <div className="flex items-center gap-3 text-sm text-savora-brown-500">
          <span aria-live="polite">{done}/{rows.length} ready</span>
          {onCheckAll && done < rows.length && (
            <button type="button" onClick={() => onCheckAll(keys)} className="font-medium text-savora-green-600 hover:underline">
              Check all
            </button>
          )}
        </div>
      </div>
      <ul className="space-y-1.5">
        {rows.map((r, idx) => {
          const key = ingredientKey(r.i);
          const isChecked = checked.includes(key);
          return (
            <li key={key}>
              {idx === firstSeasoning && firstSeasoning > 0 && <p className="mb-1.5 mt-3 text-xs font-semibold uppercase tracking-wide text-savora-brown-400">Seasoning and finishing</p>}
              <label
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-colors',
                  isChecked ? 'border-savora-green-200 bg-savora-green-50' : 'border-savora-beige-200 bg-white hover:bg-savora-beige-50',
                  highlight?.includes(r.i) && !isChecked && 'ring-2 ring-savora-green-300'
                )}
              >
                <input type="checkbox" checked={isChecked} onChange={() => onToggle(key)} className="peer sr-only" />
                <span aria-hidden className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-savora-green-400', isChecked ? 'border-savora-green-500 bg-savora-green-500 text-white' : 'border-savora-brown-300')}>
                  {isChecked && <Check className="h-3.5 w-3.5" />}
                </span>
                <span className={cn('min-w-0 flex-1 text-savora-brown-700', isChecked && 'text-savora-brown-400 line-through')}>
                  <span className="font-semibold">{r.quantity}</span> {r.ing.name}
                  {r.grams !== null && r.grams > 0 && !/\b(g|kg)\b/i.test(r.quantity) && <span className="ml-1 text-xs text-savora-brown-400">(about {formatNumber(r.grams, { metric: true })} g)</span>}
                  {r.conflicts.length > 0 && (
                    <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                      <ShieldAlert className="h-3 w-3" aria-hidden /> {r.conflicts.join(', ')}: your allergen
                    </span>
                  )}
                </span>
                {r.first !== null && <span className="shrink-0 text-xs text-savora-brown-400">step {r.first + 1}</span>}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
