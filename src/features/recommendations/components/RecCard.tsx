'use client';

import { motion } from 'framer-motion';
import { Clock, EyeOff, Flame, Info, Sparkles, ThumbsUp } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { AiBadge, Badge, SmartImage, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { logInteraction } from '../client';
import { SIGNAL_KEYS, type Components, type InteractionSource, type RecItem, type SignalKey } from '../types';

export const SIGNAL_META: Record<SignalKey, { label: string; bar: string }> = {
  content: { label: 'Your taste', bar: 'bg-savora-green-500' },
  cf: { label: 'Cooks like you', bar: 'bg-savora-brown-400' },
  popularity: { label: 'Trending', bar: 'bg-amber-400' },
  pantry: { label: 'Your pantry', bar: 'bg-sky-400' },
  explore: { label: 'Something new', bar: 'bg-violet-400' },
};

/** Stacked bar of the weighted score contributions (what each signal added to this pick). */
export function ScoreBar({ contributions, showLegend }: { contributions: Components; showLegend?: boolean }) {
  const total = SIGNAL_KEYS.reduce((s, k) => s + contributions[k], 0);
  if (total <= 0) return null;
  const parts = SIGNAL_KEYS.filter((k) => contributions[k] > 0.001).map((k) => ({ k, pct: (contributions[k] / total) * 100 }));
  return (
    <div>
      <div
        role="img"
        aria-label={`Why this pick: ${parts.map((p) => `${SIGNAL_META[p.k].label} ${Math.round(p.pct)}%`).join(', ')}`}
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-savora-beige-100"
      >
        {parts.map((p) => (
          <span key={p.k} className={SIGNAL_META[p.k].bar} style={{ width: `${p.pct}%` }} title={`${SIGNAL_META[p.k].label} ${Math.round(p.pct)}%`} />
        ))}
      </div>
      {showLegend && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-savora-brown-500">
          {parts.map((p) => (
            <li key={p.k} className="flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full', SIGNAL_META[p.k].bar)} aria-hidden />
              {SIGNAL_META[p.k].label} {Math.round(p.pct)}%
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface RecCardProps {
  item: RecItem;
  source: InteractionSource;
  /** small card for the Home carousel / recipe-page strip */
  compact?: boolean;
  /** show "More like this" / "Not interested" (logged-in users) */
  actions?: boolean;
  onDismiss?: (item: RecItem) => void;
  /** optional AI sentence (P2) */
  explanation?: string;
  className?: string;
}

export default function RecCard({ item, source, compact, actions, onDismiss, explanation, className }: RecCardProps) {
  const { user } = useAuth();
  const toast = useToast();
  const [liked, setLiked] = useState(false);
  const [legend, setLegend] = useState(false);
  const { recipe } = item;
  const href = `/recipes/${recipe._id}`;
  const vegan = recipe.dietTags.includes('vegan');
  const veg = recipe.dietTags.includes('vegetarian');

  const onOpen = () => {
    if (user) logInteraction({ recipeId: recipe._id, type: 'view', source });
  };
  const onLike = () => {
    if (liked || !user) return;
    setLiked(true);
    logInteraction({ recipeId: recipe._id, type: 'like', source });
    toast.success('Noted', `We'll show you more like ${recipe.title}.`);
  };

  const reasons = compact ? item.reasons.slice(0, 1) : item.reasons.slice(0, 2);

  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className={cn('flex flex-col overflow-hidden rounded-2xl bg-white shadow-soft transition-shadow duration-300 hover:shadow-soft-lg', className)}
    >
      <Link href={href} onClick={onOpen} className="relative block" aria-label={`Open ${recipe.title}`}>
        <SmartImage src={recipe.image.url} alt={recipe.title} className={cn('w-full object-cover', compact ? 'h-32' : 'h-44')} />
        <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
          {item.badges.includes('ai') && <AiBadge />}
          {item.badges.includes('trending') && (
            <Badge variant="amber" className="!px-2.5 !py-0.5">
              <Flame className="h-3 w-3" aria-hidden /> Trending
            </Badge>
          )}
          {item.badges.includes('new') && (
            <Badge variant="blue" className="!px-2.5 !py-0.5">
              New
            </Badge>
          )}
        </div>
      </Link>

      <div className={cn('flex flex-1 flex-col', compact ? 'p-3' : 'p-5')}>
        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-savora-brown-400">
          <span className="font-medium text-savora-green-600">{recipe.category}</span>
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3" aria-hidden /> {recipe.totalTime} min
          </span>
          {!compact && <span>{recipe.difficulty}</span>}
          {!compact && recipe.calories ? <span>{Math.round(recipe.calories)} kcal</span> : null}
          {(vegan || veg) && <span className="text-savora-green-600">{vegan ? 'Vegan' : 'Vegetarian'}</span>}
        </div>

        <Link href={href} onClick={onOpen}>
          <h3 className={cn('font-serif font-semibold text-savora-brown-800 transition-colors hover:text-savora-green-600', compact ? 'text-base' : 'text-lg')}>
            {recipe.title}
          </h3>
        </Link>

        {reasons.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Why we picked this">
            {reasons.map((r) => (
              <li key={r.kind} className="inline-flex items-center gap-1 rounded-full bg-savora-green-50 px-2.5 py-1 text-xs text-savora-green-700">
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
                {r.text}
              </li>
            ))}
          </ul>
        )}

        {!compact && explanation && <p className="mt-2 text-sm italic text-savora-brown-600">{explanation}</p>}

        {!compact && item.pantry && item.pantry.matched.length > 0 && (
          <p className="mt-2 text-xs text-savora-brown-500">
            <span className="font-medium text-sky-700">Have:</span> {item.pantry.matched.slice(0, 4).join(', ')}
            {item.pantry.missing.length > 0 && (
              <>
                {' '}
                · <span className="font-medium text-savora-brown-600">Need:</span> {item.pantry.missing.slice(0, 3).join(', ')}
                {item.pantry.missing.length > 3 ? '…' : ''}
              </>
            )}
          </p>
        )}

        {item.cautions.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.cautions.map((c) => (
              <Badge key={c} variant="amber" className="!px-2.5 !py-0.5">
                {c}
              </Badge>
            ))}
          </div>
        )}

        {!compact && item.score > 0 && (
          <div className="mt-3">
            <ScoreBar contributions={item.contributions} showLegend={legend} />
            <button
              type="button"
              onClick={() => setLegend((v) => !v)}
              aria-expanded={legend}
              className="mt-1.5 inline-flex items-center gap-1 text-xs text-savora-brown-400 hover:text-savora-brown-600"
            >
              <Info className="h-3 w-3" aria-hidden /> {legend ? 'Hide breakdown' : 'Why this?'}
            </button>
          </div>
        )}

        {actions && user && (
          <div className="mt-auto flex items-center gap-2 border-t border-savora-beige-100 pt-3">
            <button
              type="button"
              onClick={onLike}
              disabled={liked}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors',
                liked ? 'bg-savora-green-50 text-savora-green-700' : 'text-savora-brown-500 hover:bg-savora-beige-100'
              )}
            >
              <ThumbsUp className={cn('h-4 w-4', liked && 'fill-current')} aria-hidden />
              {liked ? 'Noted' : 'More like this'}
            </button>
            {onDismiss && (
              <button
                type="button"
                onClick={() => onDismiss(item)}
                className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-savora-brown-400 transition-colors hover:bg-savora-beige-100 hover:text-savora-brown-600"
              >
                <EyeOff className="h-4 w-4" aria-hidden /> Not interested
              </button>
            )}
          </div>
        )}
      </div>
    </motion.article>
  );
}

/** Loading placeholder that matches a RecCard. */
export function RecCardSkeleton({ compact }: { compact?: boolean }) {
  return (
    <div className="animate-pulse overflow-hidden rounded-2xl bg-white shadow-soft" aria-hidden>
      <div className={cn('bg-savora-beige-100', compact ? 'h-32' : 'h-44')} />
      <div className="space-y-3 p-4">
        <div className="h-3 w-1/3 rounded bg-savora-beige-100" />
        <div className="h-5 w-3/4 rounded bg-savora-beige-100" />
        <div className="h-3 w-2/3 rounded bg-savora-beige-100" />
      </div>
    </div>
  );
}
