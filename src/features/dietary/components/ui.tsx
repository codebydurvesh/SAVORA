'use client';

import { AlertTriangle, ShieldAlert, ShieldCheck, ShieldX, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/utils';
import { ALLERGEN_META } from '../data/allergen-meta';
import type { AllergenId, AllergenLevel, Verdict } from '../types';

/** Allergen emoji with an accessible name. */
export function AllergenIcon({ id, className, title }: { id: AllergenId; className?: string; title?: string }) {
  const meta = ALLERGEN_META[id];
  return (
    <span role="img" aria-label={meta.label} title={title ?? meta.label} className={cn('inline-block leading-none', className)}>
      {meta.icon}
    </span>
  );
}

const VERDICT: Record<Verdict, { label: string; badge: 'green' | 'amber' | 'red'; ring: string; Icon: typeof ShieldCheck; text: string }> = {
  safe: { label: 'Safe for you', badge: 'green', ring: 'stroke-savora-green-500', Icon: ShieldCheck, text: 'text-savora-green-700' },
  caution: { label: 'Use caution', badge: 'amber', ring: 'stroke-amber-500', Icon: AlertTriangle, text: 'text-amber-700' },
  risky: { label: 'Risky', badge: 'amber', ring: 'stroke-orange-500', Icon: ShieldAlert, text: 'text-orange-700' },
  unsafe: { label: 'Not safe for you', badge: 'red', ring: 'stroke-red-500', Icon: ShieldX, text: 'text-red-700' },
};

export const verdictText = (v: Verdict) => VERDICT[v].label;
export const verdictColor = (v: Verdict) => VERDICT[v].text;

/** Verdict pill: icon + text (colour is never the only signal). */
export function VerdictBadge({ verdict, className }: { verdict: Verdict; className?: string }) {
  const { label, badge, Icon } = VERDICT[verdict];
  return (
    <Badge variant={badge} className={className}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </Badge>
  );
}

/** Circular 0-100 score with the verdict colour. */
export function ScoreRing({ score, verdict, size = 64, className }: { score: number; verdict: Verdict; size?: number; className?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className={cn('relative shrink-0', className)} style={{ width: size, height: size }} role="img" aria-label={`Safety score ${pct} out of 100: ${VERDICT[verdict].label}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={6} className="stroke-savora-beige-200" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={6} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} className={cn('transition-all duration-700', VERDICT[verdict].ring)} />
      </svg>
      <span className={cn('absolute inset-0 flex items-center justify-center font-semibold', VERDICT[verdict].text)} style={{ fontSize: size * 0.3 }}>
        {pct}
      </span>
    </div>
  );
}

const LEVEL: Record<AllergenLevel, { label: string; variant: 'red' | 'amber' | 'beige' | 'blue' }> = {
  certain: { label: 'Contains', variant: 'red' },
  likely: { label: 'Likely', variant: 'red' },
  possible: { label: 'Possible', variant: 'amber' },
  trace: { label: 'May contain traces', variant: 'blue' },
};

export function LevelBadge({ level, confidence }: { level: AllergenLevel; confidence?: number }) {
  const l = LEVEL[level];
  return (
    <Badge variant={l.variant}>
      {l.label}
      {confidence !== undefined && level !== 'trace' ? ` ${Math.round(confidence * 100)}%` : ''}
    </Badge>
  );
}

const LAYER_TEXT: Record<string, string> = {
  catalog: 'Knowledge base',
  synonym: 'Hidden ingredient',
  implicit: 'Typical recipe',
  fuzzy: 'Typo-corrected',
  additive: 'E-number',
  cross_contact: 'Cross-contact',
  ai: 'AI second opinion',
};

export function LayerChip({ layer }: { layer: string }) {
  return <span className="rounded-full bg-savora-beige-100 px-2 py-0.5 text-[11px] font-medium text-savora-brown-600">{LAYER_TEXT[layer] ?? layer}</span>;
}

/** "AI" or "Smart rules" engine badge (ARCHITECTURE section 8). */
export function EngineBadge({ engine }: { engine: 'ai' | 'rules' }) {
  return engine === 'ai' ? (
    <Badge variant="violet" className="!px-2.5 !py-0.5" title="AI second opinion merged with the rule engine">
      <Sparkles className="h-3 w-3" aria-hidden /> AI
    </Badge>
  ) : (
    <Badge variant="beige" className="!px-2.5 !py-0.5" title="Deterministic rule engine">
      Smart rules
    </Badge>
  );
}

export function Disclaimer({ className }: { className?: string }) {
  return <p className={cn('text-xs text-savora-brown-400', className)}>Guidance only, not medical advice. Always check the pack, and ask your doctor about severe allergies.</p>;
}

export function Chip({ children, tone = 'beige', className }: { children: ReactNode; tone?: 'beige' | 'green' | 'red' | 'amber'; className?: string }) {
  const tones = { beige: 'bg-savora-beige-100 text-savora-brown-700', green: 'bg-savora-green-50 text-savora-green-700', red: 'bg-red-50 text-red-700', amber: 'bg-amber-50 text-amber-800' };
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium', tones[tone], className)}>{children}</span>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-savora-beige-100', className)} aria-hidden />;
}
