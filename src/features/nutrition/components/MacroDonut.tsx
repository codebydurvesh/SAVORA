'use client';

import { useEffect, useState } from 'react';
import { Cell, Pie, PieChart } from 'recharts';
import { cn } from '@/lib/utils';

export const MACRO_COLORS = { protein: '#476647', carbs: '#b39869', fat: '#735c46' } as const;

interface Props {
  /** grams */
  protein: number;
  carbs: number;
  fat: number;
  calories: number;
  size?: number;
  className?: string;
  /** hide the legend (e.g. when the numbers are shown elsewhere) */
  hideLegend?: boolean;
}

/** Calories-by-macro donut (Atwater 4/4/9). Legend carries the percentages as text - never colour only. */
export default function MacroDonut({ protein, carbs, fat, calories, size = 150, className, hideLegend }: Props) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const kcal = { protein: Math.max(0, protein) * 4, carbs: Math.max(0, carbs) * 4, fat: Math.max(0, fat) * 9 };
  const sum = kcal.protein + kcal.carbs + kcal.fat;
  const pct = (v: number) => (sum > 0 ? Math.round((v / sum) * 100) : 0);
  const data = sum > 0
    ? [
        { name: 'Protein', value: kcal.protein, color: MACRO_COLORS.protein },
        { name: 'Carbs', value: kcal.carbs, color: MACRO_COLORS.carbs },
        { name: 'Fat', value: kcal.fat, color: MACRO_COLORS.fat },
      ]
    : [{ name: 'None', value: 1, color: '#e8dcc8' }];

  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      <div
        className="relative"
        style={{ width: size, height: size }}
        role="img"
        aria-label={`Calories from protein ${pct(kcal.protein)}%, carbs ${pct(kcal.carbs)}%, fat ${pct(kcal.fat)}%`}
      >
        {mounted && (
          <PieChart width={size} height={size}>
            <Pie data={data} dataKey="value" innerRadius={size * 0.32} outerRadius={size * 0.48} paddingAngle={sum > 0 ? 2 : 0} stroke="none" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
          </PieChart>
        )}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold leading-none text-savora-brown-800">{Math.round(calories)}</span>
          <span className="text-[11px] text-savora-brown-400">kcal</span>
        </div>
      </div>
      {!hideLegend && (
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-savora-brown-600">
          {(
            [
              ['Protein', protein, kcal.protein, MACRO_COLORS.protein],
              ['Carbs', carbs, kcal.carbs, MACRO_COLORS.carbs],
              ['Fat', fat, kcal.fat, MACRO_COLORS.fat],
            ] as const
          ).map(([name, g, k, color]) => (
            <li key={name} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} aria-hidden />
              {name} {Math.round(g)} g <span className="text-savora-brown-400">({pct(k)}%)</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
