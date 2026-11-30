import { cx } from './ui';

/** Circular 0-100 match score. */
export default function ScoreRing({ score, size = 48, className }: { score: number; size?: number; className?: string }) {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const color = s >= 75 ? 'stroke-savora-green-500' : s >= 55 ? 'stroke-amber-400' : 'stroke-savora-brown-300';
  return (
    <div
      className={cx('relative shrink-0', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Match score ${s} out of 100`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={4} className="stroke-savora-beige-200" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - s / 100)}
          className={cx('transition-[stroke-dashoffset] duration-500', color)}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-savora-brown-800">{s}</span>
    </div>
  );
}
