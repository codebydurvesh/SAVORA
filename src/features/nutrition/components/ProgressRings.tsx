'use client';

import { cn } from '@/lib/utils';
import { MACRO_COLORS } from './MacroDonut';

interface RingProps {
  label: string;
  value: number;
  target: number;
  unit: string;
  color: string;
  /** limit-style ring (sodium, sugar): going over is bad, not just "above target" */
  limit?: boolean;
  size?: number;
}

/** SVG progress ring with a text alternative. Over 110 % of a target turns amber (red for limits). */
export function Ring({ label, value, target, unit, color, limit, size = 104 }: RingProps) {
  const ratio = target > 0 ? value / target : 0;
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const over = ratio > 1.1;
  const shown = Math.min(1, ratio);
  const ringColor = over ? (limit ? '#dc2626' : '#d97706') : color;
  const left = Math.round(target - value);
  const status = over ? `${Math.abs(left)} ${unit} over` : ratio >= 0.9 ? 'on target' : `${left} ${unit} left`;

  return (
    <div className="flex flex-col items-center text-center" role="group" aria-label={`${label}: ${Math.round(value)} of ${Math.round(target)} ${unit}, ${status}`}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#f3ece1" strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={ringColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - shown)}
            style={{ transition: 'stroke-dashoffset 600ms ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-bold leading-none text-savora-brown-800 tabular-nums">{Math.round(value)}</span>
          <span className="text-[10px] text-savora-brown-400">/ {Math.round(target)} {unit}</span>
        </div>
      </div>
      <p className="mt-1.5 text-sm font-medium text-savora-brown-700">{label}</p>
      <p className={cn('text-xs', over ? (limit ? 'text-red-600' : 'text-amber-700') : 'text-savora-brown-400')}>{status}</p>
    </div>
  );
}

export interface DayRingsProps {
  totals: { calories: number; protein: number; carbs: number; fat: number };
  targets: { calories: number; proteinG: number; carbsG: number; fatG: number };
}

export default function ProgressRings({ totals, targets }: DayRingsProps) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Ring label="Calories" value={totals.calories} target={targets.calories} unit="kcal" color="#476647" limit />
      <Ring label="Protein" value={totals.protein} target={targets.proteinG} unit="g" color={MACRO_COLORS.protein} />
      <Ring label="Carbs" value={totals.carbs} target={targets.carbsG} unit="g" color={MACRO_COLORS.carbs} />
      <Ring label="Fat" value={totals.fat} target={targets.fatG} unit="g" color={MACRO_COLORS.fat} />
    </div>
  );
}

/** Horizontal bar for fibre (goal) / sodium (limit). */
export function MiniBar({ label, value, target, unit, limit }: { label: string; value: number; target: number; unit: string; limit?: boolean }) {
  const ratio = target > 0 ? value / target : 0;
  const bad = limit && ratio > 1;
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="font-medium text-savora-brown-600">{label}{limit ? ' (limit)' : ''}</span>
        <span className={cn('tabular-nums', bad ? 'font-semibold text-red-600' : 'text-savora-brown-500')}>{Math.round(value)} / {Math.round(target)} {unit}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-savora-beige-100" role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={Math.round(target)}>
        <div className={cn('h-full rounded-full transition-all', bad ? 'bg-red-500' : limit ? 'bg-amber-400' : 'bg-savora-green-500')} style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
    </div>
  );
}
