'use client';

import { motion } from 'framer-motion';
import { Archive, ChevronDown, ThumbsDown, ThumbsUp, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { ALLERGEN_LABELS } from '@/lib/food';
import type { Context, SubstituteDTO } from '../types';
import ImpactMeter from './ImpactMeter';
import ScoreRing from './ScoreRing';
import WhyPanel from './WhyPanel';
import { Badge, EngineBadge, cx, formatCurrency } from './ui';

export interface VoteHandler {
  (item: SubstituteDTO, vote: 1 | -1 | 0): void;
}

const BREAKDOWN: { key: keyof SubstituteDTO['breakdown']; label: string; hint: string }[] = [
  { key: 'graph', label: 'Match', hint: 'Edge quality x community votes' },
  { key: 'context', label: 'Context', hint: 'How well it suits this cooking context' },
  { key: 'pantry', label: 'Pantry', hint: 'Do you have it, and how much' },
  { key: 'cost', label: 'Cost', hint: 'Cheaper is higher' },
  { key: 'nutrition', label: 'Health', hint: 'Nutrition change for your goal' },
];

const DIET_SHORT: Record<string, string> = { vegan: 'Vegan', vegetarian: 'Vegetarian', gluten_free: 'Gluten-free', dairy_free: 'Dairy-free', jain: 'Jain' };

/** One ranked substitute: score ring, quantity, impact meters, deltas, safety, explanation, vote. */
export default function SubstituteCard({
  item,
  sourceName,
  context,
  canVote,
  onVote,
  onUse,
  index = 0,
  qtyLabel,
}: {
  item: SubstituteDTO;
  sourceName: string;
  context: Context;
  canVote: boolean;
  onVote?: VoteHandler;
  onUse?: (item: SubstituteDTO) => void;
  index?: number;
  qtyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const kcal = item.nutritionDelta?.calories;
  const cheaper = item.costDelta && item.costDelta.pct <= -10;
  const pricier = item.costDelta && item.costDelta.pct >= 25;
  const lighter = kcal !== undefined && kcal <= -25;
  const mine = item.community?.mine ?? null;
  const dietBadges = item.tags.diets.filter((d) => DIET_SHORT[d]).slice(0, 3);

  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index * 0.04, 0.3) }}
      className="rounded-2xl bg-white p-5 shadow-soft"
      aria-label={`Substitute ${item.name}`}
    >
      <div className="flex items-start gap-4">
        <ScoreRing score={item.score} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-serif text-xl font-semibold text-savora-brown-800">{item.name}</h3>
            {item.pantry?.have && (
              <Badge variant="green">
                <Archive className="h-3 w-3" aria-hidden /> In pantry{item.pantry.expiresInDays !== undefined && item.pantry.expiresInDays <= 3 ? ' (use soon)' : ''}
              </Badge>
            )}
            {cheaper && <Badge variant="green">Cheaper</Badge>}
            {pricier && <Badge variant="amber">Pricier</Badge>}
            {lighter && <Badge variant="blue">Lighter</Badge>}
            {item.source === 'ai' && <EngineBadge engine="ai" />}
            {item.hops === 2 && <Badge variant="beige">2-step swap</Badge>}
          </div>
          <p className="mt-1 text-sm text-savora-brown-600">
            {item.scaledQty ? (
              <>
                {qtyLabel ? <span className="text-savora-brown-400">{qtyLabel} {sourceName} </span> : null}
                <span aria-hidden>→ </span>
                <strong className="font-medium text-savora-brown-800">{item.scaledQty}</strong>
                <span className="text-savora-brown-400"> · </span>
              </>
            ) : null}
            <span title="amount of substitute per 1 of the original">ratio {item.ratioLabel}</span>
          </p>
          {item.hops === 2 && <p className="mt-0.5 text-xs text-savora-brown-400">via {item.path.slice(1, -1).join(' → ')}</p>}
        </div>
        {canVote && onVote && item.source === 'graph' && (
          <div className="flex shrink-0 gap-1" role="group" aria-label="Rate this swap">
            <button
              type="button"
              aria-pressed={mine === 1}
              aria-label="This swap worked"
              onClick={() => onVote(item, mine === 1 ? 0 : 1)}
              className={cx('rounded-lg p-2 transition-colors hover:bg-savora-beige-100', mine === 1 ? 'text-savora-green-600' : 'text-savora-brown-300')}
            >
              <ThumbsUp className={cx('h-4 w-4', mine === 1 && 'fill-current')} aria-hidden />
            </button>
            <button
              type="button"
              aria-pressed={mine === -1}
              aria-label="This swap did not work"
              onClick={() => onVote(item, mine === -1 ? 0 : -1)}
              className={cx('rounded-lg p-2 transition-colors hover:bg-savora-beige-100', mine === -1 ? 'text-red-500' : 'text-savora-brown-300')}
            >
              <ThumbsDown className={cx('h-4 w-4', mine === -1 && 'fill-current')} aria-hidden />
            </button>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ImpactMeter label="Flavour" level={item.flavourImpact} />
        <ImpactMeter label="Texture" level={item.textureImpact} />
        {kcal !== undefined && (
          <span className="text-xs text-savora-brown-600" title="Calories for the equivalent amount">
            {kcal > 0 ? '+' : ''}
            {Math.round(kcal)} kcal
          </span>
        )}
        {item.costDelta && (
          <span className="text-xs text-savora-brown-600" title="Approximate cost for the equivalent amount">
            {item.costDelta.amount > 0 ? '+' : ''}
            {formatCurrency(item.costDelta.amount)}
          </span>
        )}
        {item.contextFit !== 'ideal' && (
          <span className="inline-flex items-center gap-1 text-xs text-amber-700">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
            {item.contextFit === 'poor' ? `Not ideal for ${context}` : `Works, but better for ${item.contexts.join(' / ')}`}
          </span>
        )}
      </div>

      {item.notes && <p className="mt-3 text-sm text-savora-brown-500">{item.notes}</p>}
      {item.prep && <p className="mt-2 rounded-lg bg-savora-green-50 p-2 text-sm text-savora-green-800">How to make it: {item.prep}</p>}

      {(item.safety.cautions.length > 0 || item.tags.allergens.length > 0 || dietBadges.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {dietBadges.map((d) => (
            <Badge key={d} variant="green">
              {DIET_SHORT[d]}
            </Badge>
          ))}
          {item.tags.allergens.map((a) => (
            <Badge key={a} variant="beige" title="Contains this allergen">
              contains {ALLERGEN_LABELS[a]?.split(' (')[0].split(' /')[0].toLowerCase() ?? a}
            </Badge>
          ))}
          {item.safety.cautions.map((c) => (
            <span key={c} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-700">
              <TriangleAlert className="h-3 w-3" aria-hidden /> {c}
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-1 text-sm font-medium text-savora-green-600 hover:text-savora-green-700"
        >
          Why it works
          <ChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        {onUse && (
          <button type="button" onClick={() => onUse(item)} className="text-sm text-savora-brown-500 underline-offset-2 hover:underline">
            Search swaps for {item.name.toLowerCase()}
          </button>
        )}
      </div>

      {open && (
        <div className="mt-3 space-y-3">
          <WhyPanel from={sourceName} to={item.name} why={item.why} context={context} />
          <div className="grid grid-cols-5 gap-2" aria-label="Score breakdown">
            {BREAKDOWN.map((b) => {
              const v = item.breakdown[b.key];
              return (
                <div key={b.key} title={`${b.hint}${v === null ? ' (log in to include)' : ''}`} className="text-center">
                  <div className="h-1.5 overflow-hidden rounded-full bg-savora-beige-200">
                    <div className="h-full rounded-full bg-savora-green-400" style={{ width: `${Math.round((v ?? 0) * 100)}%` }} />
                  </div>
                  <span className="mt-1 block text-[11px] text-savora-brown-400">{b.label}</span>
                </div>
              );
            })}
          </div>
          {item.community && (item.community.up > 0 || item.community.down > 0) && (
            <p className="text-xs text-savora-brown-400">
              Community: {item.community.up} found this works, {item.community.down} did not.
            </p>
          )}
        </div>
      )}
    </motion.article>
  );
}
