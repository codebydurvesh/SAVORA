'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Timer } from 'lucide-react';
import { useMemo } from 'react';
import type { CookTimer } from '../lib/cookReducer';
import { scaleQuantityText } from '../lib/quantity';
import { extractTemperatures, formatClock, formatDuration } from '../lib/timerExtractor';
import type { CookRecipe, TimerSpec } from '../types';
import GlossaryText from './GlossaryText';
import { cn } from '@/lib/utils';

const TEXT_SIZES = ['text-2xl leading-snug sm:text-4xl', 'text-3xl leading-snug sm:text-5xl', 'text-4xl leading-tight sm:text-6xl'];

/**
 * One big step: glossary terms, inline timer chips, temperature badges, "needed now" ingredient chips (scaled) and one-tap timers.
 * Animated between steps (instant when the user prefers reduced motion).
 */
export default function StepView({
  recipe,
  stepIndex,
  factor,
  stepIngredients,
  specs,
  timers,
  textScale,
  onStartTimer,
}: {
  recipe: CookRecipe;
  stepIndex: number;
  factor: number;
  stepIngredients: number[];
  specs: TimerSpec[];
  timers: CookTimer[];
  textScale: 0 | 1 | 2;
  onStartTimer: (spec: TimerSpec) => void;
}) {
  const reduce = useReducedMotion();
  const step = recipe.steps[stepIndex];
  const temps = useMemo(() => (step ? extractTemperatures(step.text) : []), [step]);
  if (!step) return null;

  const running = (s: TimerSpec) => timers.some((t) => t.stepIndex === stepIndex && t.totalSec === s.lowSec && t.status !== 'ringing');

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={stepIndex}
        initial={reduce ? false : { opacity: 0, x: 40 }}
        animate={{ opacity: 1, x: 0 }}
        exit={reduce ? undefined : { opacity: 0, x: -40 }}
        transition={{ duration: 0.18 }}
        className="mx-auto w-full max-w-4xl"
      >
        <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-savora-green-600">
          Step {stepIndex + 1} of {recipe.steps.length}
        </p>
        <p className={cn('font-serif font-medium text-savora-brown-800', TEXT_SIZES[textScale])} data-testid="step-text">
          <GlossaryText text={step.text} timers={specs} temps={temps} onStartTimer={onStartTimer} />
        </p>

        {stepIngredients.length > 0 && (
          <div className="mt-6" aria-label="Ingredients for this step">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-savora-brown-400">You need now</p>
            <ul className="flex flex-wrap gap-2">
              {stepIngredients.map((i) => {
                const ing = recipe.ingredients[i];
                return (
                  <li key={i} className="rounded-full bg-white px-3.5 py-1.5 text-base text-savora-brown-700 shadow-soft">
                    <span className="font-semibold">{scaleQuantityText(ing.quantity, factor).text}</span> {ing.name}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {specs.length > 0 && (
          <div className="mt-6 flex flex-wrap gap-3">
            {specs.map((s, i) => (
              <button
                key={`${s.start}-${i}`}
                type="button"
                onClick={() => onStartTimer(s)}
                disabled={running(s)}
                className="inline-flex items-center gap-2 rounded-2xl bg-savora-green-500 px-5 py-3 text-lg font-semibold text-white shadow-soft transition-colors hover:bg-savora-green-600 disabled:bg-savora-green-100 disabled:text-savora-green-700"
              >
                <Timer className="h-5 w-5" aria-hidden />
                {running(s) ? 'Timer running' : `Start ${formatClock(s.lowSec)} timer`}
                <span className="text-sm font-normal opacity-80">
                  {s.label}
                  {s.highSec > s.lowSec ? ` (up to ${formatDuration(s.highSec)})` : ''}
                </span>
              </button>
            ))}
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
