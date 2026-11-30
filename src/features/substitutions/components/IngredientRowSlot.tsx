'use client';

import { Repeat } from 'lucide-react';
import { useRef, useState } from 'react';
import type { RecipeDTO, RecipeIngredientDTO } from '@/types/recipe';
import { useRecipeSwaps } from '../hooks/useRecipeSwaps';
import { useSwapBasket } from '../hooks/useSwapStore';
import SubstitutePopover from './SubstitutePopover';
import { cx } from './ui';

/**
 * A small swap icon next to an ingredient. Opening it shows the ranked substitutes for THIS ingredient in the context of
 * THIS recipe. No request is made on mount; the first open loads the swaps of the whole recipe once (shared by all rows).
 */
export default function IngredientRowSlot({
  recipe,
  ingredient,
  index,
}: {
  recipe: RecipeDTO;
  ingredient: RecipeIngredientDTO;
  index: number;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const { data, error, loading, load, reload } = useRecipeSwaps(recipe._id);
  const { basket, pick, unpick } = useSwapBasket(recipe._id);
  const row = data?.rows.find((r) => r.index === index);
  const noSwaps = Boolean(data) && (row?.resolvedId === null || (row && row.substitutes.length === 0 && row.excludedCount === 0));
  const picked = basket[index];

  if (!recipe._id || !ingredient?.name) return null;

  const href = `/substitutions?ingredient=${encodeURIComponent(ingredient.name.slice(0, 80))}&recipeId=${recipe._id}`;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={`Substitutes for ${ingredient.name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={noSwaps ? 'No known substitutes' : picked ? `Swap picked: ${picked.substituteName}` : 'Find a substitute'}
        onClick={() => {
          load();
          setOpen((o) => !o);
        }}
        className={cx(
          'relative -my-1 shrink-0 rounded-lg p-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400',
          noSwaps ? 'text-savora-brown-200' : 'text-savora-brown-400 hover:bg-savora-beige-100 hover:text-savora-green-600',
          picked && 'bg-savora-green-50 text-savora-green-600'
        )}
      >
        <Repeat className="h-4 w-4" aria-hidden />
        {picked && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-savora-green-500" aria-hidden />}
      </button>
      {open && (
        <SubstitutePopover
          anchorRef={btnRef}
          onClose={() => setOpen(false)}
          title={ingredient.name}
          loading={loading}
          error={error ? 'Could not load swaps.' : undefined}
          onRetry={reload}
          row={row}
          contextLabel={data?.context}
          pickedId={picked?.substituteId}
          searchHref={href}
          onPick={(s) =>
            picked?.substituteId === s.id
              ? unpick(index)
              : pick(index, { substituteId: s.id, substituteName: s.name, originalName: ingredient.name })
          }
        />
      )}
    </>
  );
}
