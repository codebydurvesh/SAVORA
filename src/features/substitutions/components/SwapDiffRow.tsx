'use client';

import { ArrowRight } from 'lucide-react';
import type { ExplainItem, TransformSwap } from '../types';
import ImpactMeter from './ImpactMeter';
import { Badge } from './ui';

const REASON: Record<string, { label: string; variant: 'green' | 'beige' | 'blue' | 'violet' }> = {
  alternative: { label: 'already in recipe', variant: 'beige' },
  pick: { label: 'your pick', variant: 'violet' },
  calorie: { label: 'lighter', variant: 'blue' },
};

/** One before -> after ingredient row with a "change swap" selector (alternatives are other safe candidates). */
export default function SwapDiffRow({
  swap,
  explain,
  onChoose,
  selectedId,
}: {
  swap: TransformSwap;
  explain?: ExplainItem;
  onChoose: (index: number, substituteId: string | null) => void;
  selectedId?: string;
}) {
  const tag = REASON[swap.reason];
  return (
    <li className="rounded-xl border border-savora-beige-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm text-savora-brown-400 line-through decoration-savora-brown-300">
          {swap.original.quantity} {swap.original.name}
        </span>
        <ArrowRight className="h-4 w-4 shrink-0 text-savora-green-500" aria-hidden />
        <strong className="text-sm font-semibold text-savora-green-700">{swap.substitute.display}</strong>
        {tag && <Badge variant={tag.variant}>{tag.label}</Badge>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <ImpactMeter label="Flavour" level={swap.flavourImpact} />
        <ImpactMeter label="Texture" level={swap.textureImpact} />
        <span className="text-xs text-savora-brown-400">ratio {swap.ratioLabel}</span>
        {swap.alternatives.length > 0 && (
          <label className="ml-auto inline-flex items-center gap-2 text-xs text-savora-brown-500">
            <span className="sr-only">Change the swap for {swap.original.name}</span>
            <select
              aria-label={`Change the swap for ${swap.original.name}`}
              value={selectedId ?? ''}
              onChange={(e) => onChoose(swap.index, e.target.value || null)}
              className="rounded-lg border border-savora-beige-300 bg-white px-2 py-1 text-xs text-savora-brown-700 focus:outline-none focus:ring-2 focus:ring-savora-green-400"
            >
              <option value="">{selectedId ? 'Back to best match' : 'Alternatives'}</option>
              {swap.alternatives.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.score})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {swap.notes && <p className="mt-2 text-xs text-savora-brown-500">{swap.notes}</p>}
      {swap.substitute.prep && <p className="mt-1 text-xs text-savora-green-800">Prep: {swap.substitute.prep}</p>}
      {explain && (
        <p className="mt-2 rounded-lg bg-savora-beige-100 p-2 text-xs text-savora-brown-600">
          {explain.why}
          {explain.tips[0] ? ` Tip: ${explain.tips[0]}` : ''}
        </p>
      )}
    </li>
  );
}
