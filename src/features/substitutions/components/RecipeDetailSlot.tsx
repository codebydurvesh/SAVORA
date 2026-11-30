'use client';

import { ChevronDown, Repeat } from 'lucide-react';
import { useState } from 'react';
import type { RecipeDTO } from '@/types/recipe';
import TransformerPanel from './TransformerPanel';
import { cx } from './ui';

/**
 * Smart tools card: "Substitutions and transformations". Collapsible; nothing is fetched until the user picks a goal
 * or adds a swap from an ingredient row to the basket.
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const [open, setOpen] = useState(true);
  if (!recipe?._id || !recipe.ingredients?.length) return null;
  return (
    <section className="rounded-2xl bg-white p-6 shadow-soft" aria-labelledby={`subs-${recipe._id}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={`subs-panel-${recipe._id}`}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <span id={`subs-${recipe._id}`} className="flex items-center gap-2 font-serif text-xl font-semibold text-savora-brown-800">
          <Repeat className="h-5 w-5 text-savora-green-600" aria-hidden /> Substitutions and transformations
        </span>
        <ChevronDown className={cx('h-5 w-5 shrink-0 text-savora-brown-400 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id={`subs-panel-${recipe._id}`} className="mt-4">
          <p className="mb-4 text-sm text-savora-brown-500">
            Swap any ingredient (tap the swap icon beside it) or convert the whole recipe, then save it as your own variant.
          </p>
          <TransformerPanel recipe={{ _id: recipe._id, title: recipe.title, servings: recipe.servings }} />
        </div>
      )}
    </section>
  );
}
