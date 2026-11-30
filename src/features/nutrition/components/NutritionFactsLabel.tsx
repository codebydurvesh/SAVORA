'use client';

import { useMemo } from 'react';
import { scaleNutrients } from '@/lib/food/nutrients';
import type { Nutrients } from '@/lib/food/types';
import { cn } from '@/lib/utils';
import { buildLabel } from '../lib/label';
import type { CoverageInfo } from '../types';

interface Props {
  /** nutrients of ONE serving of the recipe */
  perServing: Nutrients;
  servingGrams: number;
  /** servings the recipe makes */
  servings: number;
  /** servings eaten (1 = the label shows one serving; the scaler on the page changes it) */
  portion?: number;
  coverage?: CoverageInfo;
  className?: string;
}

/** FDA-style Nutrition Facts panel (21 CFR 101.9(c) rounding, %DV from unrounded values). Titled "(estimate)". */
export default function NutritionFactsLabel({ perServing, servingGrams, servings, portion = 1, coverage, className }: Props) {
  const label = useMemo(
    () => buildLabel(scaleNutrients(perServing, portion), servingGrams * portion, servings),
    [perServing, servingGrams, servings, portion]
  );
  const incomplete = coverage && coverage.score < 0.6;
  const approx = coverage && coverage.score >= 0.6 && coverage.score < 0.9;

  return (
    <div className={cn('w-full max-w-[360px] border-2 border-black bg-white p-2 font-sans text-black', className)} aria-label="Nutrition facts (estimate)">
      <h3 className="border-b border-black pb-0.5 font-sans text-3xl font-black leading-none tracking-tight">Nutrition Facts</h3>
      <p className="text-[11px] italic text-neutral-600">estimate</p>
      <p className="mt-1 text-sm">
        {Number.isInteger(servings) ? servings : servings.toFixed(1)} serving{servings === 1 ? '' : 's'} per recipe
      </p>
      <p className="flex justify-between border-b-[8px] border-black pb-1 text-sm font-bold">
        <span>Serving size</span>
        <span>{label.servingText}</span>
      </p>

      <p className="mt-1 text-xs font-bold">Amount per serving</p>
      <p className="flex items-end justify-between border-b-4 border-black pb-1">
        <span className="text-3xl font-black leading-none">Calories</span>
        <span className="text-4xl font-black leading-none">{label.calories}</span>
      </p>

      <p className="border-b border-black py-0.5 text-right text-xs font-bold">% Daily Value*</p>
      <ul>
        {label.rows.map((r) => (
          <li key={r.key} className={cn('flex items-baseline justify-between border-b border-neutral-400 py-0.5 text-sm', r.indent && 'pl-5')}>
            <span>
              <span className={r.bold ? 'font-bold' : ''}>{r.label}</span> {r.text}
            </span>
            {r.dv !== null && <span className="font-bold">{r.dv}%</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] leading-snug text-neutral-700">* {label.footnote}</p>

      {(incomplete || approx) && (
        <p className={cn('mt-2 rounded px-2 py-1 text-[11px] font-medium', incomplete ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')}>
          {incomplete ? 'Incomplete data - values understate the real nutrition.' : 'Approximate - some ingredients were estimated or unknown.'}
        </p>
      )}
    </div>
  );
}
