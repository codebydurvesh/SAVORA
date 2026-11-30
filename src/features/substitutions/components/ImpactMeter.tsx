import { IMPACT_LABELS } from '../data/roles';
import { cx } from './ui';

const DOT: Record<number, string> = {
  0: 'bg-savora-beige-300',
  1: 'bg-savora-green-400',
  2: 'bg-amber-400',
  3: 'bg-red-400',
};

/** Three-dot impact meter with a text label (colour is never the only signal). */
export default function ImpactMeter({ label, level, className }: { label: string; level: number; className?: string }) {
  const lv = Math.max(0, Math.min(3, Math.round(level)));
  const text = IMPACT_LABELS[lv];
  return (
    <span
      className={cx('inline-flex items-center gap-1.5 text-xs text-savora-brown-600', className)}
      role="img"
      aria-label={`${label} impact: ${text.toLowerCase()}, ${lv} of 3`}
    >
      <span className="font-medium">{label}</span>
      <span className="flex gap-0.5" aria-hidden>
        {[1, 2, 3].map((i) => (
          <span key={i} className={cx('h-2 w-2 rounded-full', i <= lv ? DOT[lv] : 'bg-savora-beige-200')} />
        ))}
      </span>
      <span className="text-savora-brown-400">{text}</span>
    </span>
  );
}
