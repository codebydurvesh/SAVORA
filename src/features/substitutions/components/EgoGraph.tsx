'use client';

import type { SubstituteDTO } from '../types';

const W = 340;
const H = 300;
const CX = W / 2;
const CY = H / 2;

const short = (s: string, n = 13) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Radial knowledge-graph view: the searched ingredient in the centre, direct (1-hop) substitutes on the inner ring,
 * 2-hop substitutes on the outer ring near their parent. Edge width ~ score. Pure SVG, deterministic layout.
 */
export default function EgoGraph({ source, items, onPick }: { source: string; items: SubstituteDTO[]; onPick?: (name: string) => void }) {
  const hop1 = items.filter((i) => i.hops === 1).slice(0, 7);
  const hop2 = items.filter((i) => i.hops === 2).slice(0, 4);
  if (hop1.length + hop2.length === 0) return null;

  const r1 = 88;
  const r2 = 128;
  const angle = (i: number, n: number) => (-Math.PI / 2) + (i / Math.max(n, 1)) * Math.PI * 2;
  const pos1 = hop1.map((it, i) => ({ it, x: CX + r1 * Math.cos(angle(i, hop1.length)), y: CY + r1 * Math.sin(angle(i, hop1.length)), a: angle(i, hop1.length) }));
  const pos2 = hop2.map((it, i) => {
    const parent = pos1.find((p) => p.it.name === it.path[1]);
    const a = (parent?.a ?? angle(i, hop2.length)) + (i % 2 === 0 ? 0.28 : -0.28);
    return { it, x: CX + r2 * Math.cos(a), y: CY + r2 * Math.sin(a), parent };
  });

  return (
    <figure className="rounded-2xl bg-white p-4 shadow-soft" aria-label={`Substitution graph for ${source}`}>
      <figcaption className="mb-1 font-serif text-lg font-semibold text-savora-brown-800">Knowledge graph</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${source} connected to ${hop1.length + hop2.length} substitutes`}>
        {pos1.map((p) => (
          <line key={`e-${p.it.id}`} x1={CX} y1={CY} x2={p.x} y2={p.y} className="stroke-savora-green-300" strokeWidth={1 + p.it.score / 40} strokeLinecap="round" opacity={0.8} />
        ))}
        {pos2.map((p) => (
          <line
            key={`e2-${p.it.id}`}
            x1={p.parent?.x ?? CX}
            y1={p.parent?.y ?? CY}
            x2={p.x}
            y2={p.y}
            className="stroke-savora-beige-400"
            strokeWidth={1 + p.it.score / 50}
            strokeDasharray="4 3"
            strokeLinecap="round"
          />
        ))}
        {pos1.map((p) => (
          <g key={p.it.id} onClick={() => onPick?.(p.it.name)} className={onPick ? 'cursor-pointer' : undefined}>
            <title>{`${p.it.name}: ${p.it.score}/100`}</title>
            <circle cx={p.x} cy={p.y} r={7 + p.it.score / 14} className="fill-savora-green-100 stroke-savora-green-400" strokeWidth={1.5} />
            <text x={p.x} y={p.y + 20 + p.it.score / 14} textAnchor="middle" className="fill-savora-brown-700 text-[10px]">
              {short(p.it.name)}
            </text>
          </g>
        ))}
        {pos2.map((p) => (
          <g key={`n2-${p.it.id}`} onClick={() => onPick?.(p.it.name)} className={onPick ? 'cursor-pointer' : undefined}>
            <title>{`${p.it.name} (2 steps): ${p.it.score}/100`}</title>
            <circle cx={p.x} cy={p.y} r={6} className="fill-savora-beige-100 stroke-savora-beige-500" strokeWidth={1.2} />
            <text x={p.x} y={p.y + 17} textAnchor="middle" className="fill-savora-brown-500 text-[9px]">
              {short(p.it.name, 12)}
            </text>
          </g>
        ))}
        <circle cx={CX} cy={CY} r={26} className="fill-savora-green-500" />
        <text x={CX} y={CY + 4} textAnchor="middle" className="fill-white text-[11px] font-semibold">
          {short(source, 10)}
        </text>
      </svg>
      <p className="mt-1 text-xs text-savora-brown-400">Line thickness shows the match score. Dashed lines are 2-step swaps.</p>
    </figure>
  );
}
