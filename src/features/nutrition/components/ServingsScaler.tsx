'use client';

import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props {
  value: number;
  onChange: (v: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}

const clean = (n: number) => Math.round(n * 100) / 100;

/** - / + stepper (client-side scaling, no refetch). */
export default function ServingsScaler({ value, onChange, label, min = 0.5, max = 20, step = 0.5, className }: Props) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, clean(v))));
  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <span className="text-sm text-savora-brown-600">{label}</span>
      <div className="inline-flex items-center rounded-xl bg-savora-beige-100 p-1">
        <button
          type="button"
          onClick={() => set(value - step)}
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          className="rounded-lg p-1.5 text-savora-brown-600 transition-colors hover:bg-white disabled:opacity-40"
        >
          <Minus className="h-4 w-4" />
        </button>
        <span className="min-w-[3rem] text-center text-sm font-semibold tabular-nums text-savora-brown-800" aria-live="polite">
          {value}
        </span>
        <button
          type="button"
          onClick={() => set(value + step)}
          disabled={value >= max}
          aria-label={`Increase ${label}`}
          className="rounded-lg p-1.5 text-savora-brown-600 transition-colors hover:bg-white disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
