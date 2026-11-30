'use client';

import { cn } from '@/lib/utils';
import type { NutriGrade, NutriScoreResult } from '../types';

const GRADES: NutriGrade[] = ['A', 'B', 'C', 'D', 'E'];

/** Official Nutri-Score palette; text colour chosen for contrast (dark on yellow / light green). */
const COLORS: Record<NutriGrade, { bg: string; text: string }> = {
  A: { bg: '#038141', text: '#ffffff' },
  B: { bg: '#85bb2f', text: '#1f2d0b' },
  C: { bg: '#fecb02', text: '#3a2f00' },
  D: { bg: '#ee8100', text: '#ffffff' },
  E: { bg: '#e63e11', text: '#ffffff' },
};

export const NUTRI_TOOLTIP =
  'Nutri-Score (2017 algorithm) per 100 g of the finished dish - an estimate from the listed ingredients. Fats/oils and cheese exceptions are not applied.';

/** Compact pill for recipe cards: "Nutri-Score [B]". */
export function NutriScorePill({ grade, className }: { grade: NutriGrade; className?: string }) {
  const c = COLORS[grade];
  return (
    <span
      title={NUTRI_TOOLTIP}
      className={cn('inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-savora-brown-600 ring-1 ring-savora-beige-300', className)}
    >
      Nutri-Score
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold" style={{ background: c.bg, color: c.text }}>
        {grade}
      </span>
    </span>
  );
}

/** The A-E strip with the current grade enlarged. */
export default function NutriScoreBadge({ grade, className }: { grade: NutriGrade; className?: string }) {
  return (
    <div className={cn('inline-flex items-end gap-0.5 rounded-xl bg-white p-1 ring-1 ring-savora-beige-300', className)} role="img" aria-label={`Nutri-Score ${grade}`} title={NUTRI_TOOLTIP}>
      {GRADES.map((g) => {
        const active = g === grade;
        const c = COLORS[g];
        return (
          <span
            key={g}
            aria-hidden
            className={cn('flex items-center justify-center rounded-lg font-bold transition-all', active ? 'h-10 w-10 text-xl shadow-soft' : 'h-7 w-7 text-xs opacity-45')}
            style={{ background: c.bg, color: c.text }}
          >
            {g}
          </span>
        );
      })}
    </div>
  );
}

function Bar({ label, points, max, tone }: { label: string; points: number; max: number; tone: 'neg' | 'pos' }) {
  return (
    <div className="flex items-center gap-3 text-xs">
      <span className="w-24 shrink-0 text-savora-brown-500">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-savora-beige-100">
        <div className={cn('h-full rounded-full', tone === 'neg' ? 'bg-amber-500' : 'bg-savora-green-500')} style={{ width: `${(points / max) * 100}%` }} />
      </div>
      <span className="w-10 text-right tabular-nums text-savora-brown-700">
        {points}/{max}
      </span>
    </div>
  );
}

/** "Why this grade": points per component and the improvement hint. */
export function NutriScoreBreakdown({ result }: { result: NutriScoreResult }) {
  const { negative, positive, proteinCounted } = result.points;
  const bev = result.kind === 'beverage';
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-savora-brown-400">Why {result.grade}? (score {result.score})</p>
      <Bar label="Energy" points={negative.energy} max={10} tone="neg" />
      <Bar label="Sugars" points={negative.sugars} max={10} tone="neg" />
      <Bar label="Saturated fat" points={negative.satFat} max={10} tone="neg" />
      <Bar label="Sodium" points={negative.sodium} max={10} tone="neg" />
      <Bar label="Fruit / veg / legumes" points={positive.fvl} max={bev ? 10 : 5} tone="pos" />
      <Bar label="Fibre" points={positive.fibre} max={5} tone="pos" />
      <Bar label={proteinCounted ? 'Protein' : 'Protein (not counted)'} points={positive.protein} max={5} tone="pos" />
      {result.hint && <p className="rounded-lg bg-savora-beige-50 p-2 text-xs text-savora-brown-600">{result.hint}</p>}
    </div>
  );
}
