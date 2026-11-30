'use client';

import { ChefHat, MessageCircle, Play, Timer } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { Card, buttonClasses } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { RecipeDTO } from '@/types/recipe';
import { openAssistant } from '../lib/assistantBus';
import { extractTimers } from '../lib/timerExtractor';

const CHIPS = ['Can I make this ahead?', 'What can I substitute here?', "How do I know it's done?"];

/** "Smart tools" card on the recipe page: start cook mode, or ask the assistant about this recipe (opens the floating chat). */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const steps = useMemo(() => recipe.steps ?? [], [recipe.steps]);
  const timerCount = useMemo(() => steps.reduce((n, s) => n + extractTimers(s.instruction ?? '').length, 0), [steps]);
  const minutes = (recipe.prepTime || 0) + (recipe.cookTime || 0);
  const canCook = steps.length > 0;
  const ask = (prompt?: string) => openAssistant({ recipeId: recipe._id, recipeTitle: recipe.title, prompt, send: false });

  return (
    <Card className="border border-savora-green-100" data-testid="cook-mode-card">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-savora-green-100 text-savora-green-600">
          <ChefHat className="h-6 w-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Cook mode and assistant</h3>
          <p className="mt-0.5 text-sm text-savora-brown-500">
            {canCook ? (
              <>
                Step by step, hands-free: {steps.length} step{steps.length === 1 ? '' : 's'}
                {minutes ? `, about ${minutes} min` : ''}
                {timerCount > 0 && (
                  <span className="ml-1 inline-flex items-center gap-1 text-savora-green-700">
                    <Timer className="h-3.5 w-3.5" aria-hidden /> {timerCount} timer{timerCount === 1 ? '' : 's'} detected
                  </span>
                )}
              </>
            ) : (
              'This recipe has no steps yet, so cook mode is not available.'
            )}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        {canCook ? (
          <Link href={`/cook/${recipe._id}`} className={cn(buttonClasses('primary', 'md', 'gap-2'), 'flex-1')}>
            <Play className="h-4 w-4" aria-hidden /> Start Cook Mode
          </Link>
        ) : (
          <span className={cn(buttonClasses('primary', 'md', 'flex-1 gap-2'), 'pointer-events-none opacity-50')} aria-disabled>
            <Play className="h-4 w-4" aria-hidden /> Start Cook Mode
          </span>
        )}
        <button type="button" onClick={() => ask()} className={cn(buttonClasses('outline', 'md', 'gap-2'), 'flex-1')}>
          <MessageCircle className="h-4 w-4" aria-hidden /> Ask the assistant about this recipe
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {CHIPS.map((c) => (
          <button key={c} type="button" onClick={() => ask(c)} className="rounded-full bg-savora-beige-100 px-3 py-1.5 text-sm text-savora-brown-600 transition-colors hover:bg-savora-green-50 hover:text-savora-green-700">
            {c}
          </button>
        ))}
      </div>
    </Card>
  );
}
