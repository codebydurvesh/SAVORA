'use client';

import { budgetTone, inr } from '../lib/format';

const TONE_COLOR = { good: '#476647', warn: '#d97706', bad: '#b91c1c' } as const;
const R = 78;
const ARC = Math.PI * R; // length of the semicircle

/**
 * Semicircle budget gauge (hand-written SVG). Compares the NET cost (after pantry) with the weekly budget:
 * green below 85 %, amber 85-100 %, red above 100 %.
 */
export default function BudgetGauge({ net, gross, budget, savings }: { net: number; gross: number; budget: number; savings: number }) {
  const pct = budget > 0 ? Math.round((net / budget) * 100) : 0;
  const tone = budgetTone(pct);
  const fill = Math.min(1, pct / 100) * ARC;
  return (
    <div className="flex flex-col items-center" data-testid="budget-gauge">
      <svg viewBox="0 0 180 104" className="w-full max-w-[260px]" role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={Math.round(net)} aria-label={`Plan cost ${inr(net)} of a ${inr(budget)} budget`}>
        <path d="M 12 92 A 78 78 0 0 1 168 92" fill="none" stroke="#f3ece1" strokeWidth="14" strokeLinecap="round" />
        <path d="M 12 92 A 78 78 0 0 1 168 92" fill="none" stroke={TONE_COLOR[tone]} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${fill} ${ARC}`} style={{ transition: 'stroke-dasharray 0.6s ease, stroke 0.3s' }} />
        <text x="90" y="70" textAnchor="middle" className="fill-savora-brown-800" style={{ font: '700 24px Inter, system-ui, sans-serif' }}>
          {inr(net)}
        </text>
        <text x="90" y="88" textAnchor="middle" className="fill-savora-brown-500" style={{ font: '500 11px Inter, system-ui, sans-serif' }}>
          of {inr(budget)} budget
        </text>
      </svg>
      <p className="-mt-1 text-sm font-medium" style={{ color: TONE_COLOR[tone] }}>
        {pct > 100 ? `${pct - 100}% over budget` : `${pct}% of budget used`}
      </p>
      <p className="mt-1 text-center text-xs text-savora-brown-500">
        Plan estimate (list prices) {inr(gross)}
        {savings > 0.5 ? ` - pantry covers ${inr(savings)}` : ''}
      </p>
    </div>
  );
}
