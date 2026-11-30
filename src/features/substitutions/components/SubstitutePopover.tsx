'use client';

import { Check, ExternalLink, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { RecipeRowSwaps, SubstituteDTO } from '../types';
import ImpactMeter from './ImpactMeter';
import ScoreRing from './ScoreRing';
import { Badge, Spinner, cx } from './ui';

const WIDTH = 344;

export default function SubstitutePopover({
  anchorRef,
  onClose,
  title,
  loading,
  error,
  onRetry,
  row,
  pickedId,
  onPick,
  searchHref,
  contextLabel,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  title: string;
  loading: boolean;
  error?: string;
  onRetry: () => void;
  row?: RecipeRowSwaps;
  pickedId?: string;
  onPick: (item: SubstituteDTO) => void;
  searchHref: string;
  contextLabel?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // desktop: anchor under the icon (clamped to the viewport); mobile (< 640px): bottom sheet via CSS
  useLayoutEffect(() => {
    const place = () => {
      const a = anchorRef.current;
      if (!a || window.innerWidth < 640) return setPos(null);
      const r = a.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.right - WIDTH), window.innerWidth - WIDTH - 8);
      const below = r.bottom + 8;
      const top = below + 360 > window.innerHeight ? Math.max(8, r.top - 8 - Math.min(420, window.innerHeight - 16)) : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorRef]);

  // Esc / outside click close; focus moves in and returns to the icon
  useEffect(() => {
    const anchor = anchorRef.current;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && panelRef.current) {
        const f = panelRef.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),[tabindex="0"]');
        if (f.length === 0) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === panelRef.current) {
          e.preventDefault();
          last.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      anchor?.focus?.();
    };
  }, [anchorRef, onClose]);

  if (!mounted) return null;

  const items = row?.substitutes ?? [];
  return createPortal(
    <>
      <div className="fixed inset-0 z-[55] bg-black/30 sm:hidden" aria-hidden onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-label={`Substitutes for ${title}`}
        tabIndex={-1}
        style={pos ? { top: pos.top, left: pos.left, width: WIDTH } : undefined}
        className={cx(
          'fixed z-[60] flex max-h-[75vh] flex-col overflow-hidden bg-white shadow-soft-lg outline-none',
          pos ? 'rounded-2xl border border-savora-beige-200' : 'inset-x-0 bottom-0 rounded-t-2xl'
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-savora-beige-200 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-serif text-lg font-semibold text-savora-brown-800">Swap {title}</p>
            <p className="text-xs text-savora-brown-400">Ranked for your recipe{contextLabel ? ` (${contextLabel})` : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-savora-brown-400 hover:bg-savora-beige-100">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>

        <div className="overflow-y-auto px-4 py-3">
          {loading && (
            <div className="flex items-center gap-3 py-6 text-sm text-savora-brown-500" aria-live="polite">
              <Spinner size="sm" /> Finding the best swaps...
            </div>
          )}
          {error && !loading && (
            <div role="alert" className="py-4 text-sm text-red-700">
              {error}{' '}
              <button type="button" className="link" onClick={onRetry}>
                Try again
              </button>
            </div>
          )}
          {!loading && !error && row && items.length === 0 && (
            <div className="py-4 text-sm text-savora-brown-500">
              {row.resolvedId === null ? 'We do not have swaps for this ingredient yet.' : 'No safe substitutes found with your restrictions.'}{' '}
              <Link href={searchHref} className="link">
                Ask for AI ideas
              </Link>
              {row.excludedCount > 0 && <p className="mt-2 text-xs text-savora-brown-400">{row.excludedCount} option(s) were hidden for your restrictions.</p>}
            </div>
          )}
          <ul className="space-y-3">
            {items.map((s) => {
              const kcal = s.nutritionDelta?.calories;
              const picked = pickedId === s.id;
              return (
                <li key={s.id} className="rounded-xl border border-savora-beige-200 p-3">
                  <div className="flex items-start gap-3">
                    <ScoreRing score={s.score} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-savora-brown-800">{s.name}</p>
                      <p className="text-sm text-savora-brown-600">
                        {s.scaledQty ? <strong className="font-medium">{s.scaledQty}</strong> : null}
                        {s.scaledQty ? <span className="text-savora-brown-300"> · </span> : null}
                        <span className="text-savora-brown-400">ratio {s.ratioLabel}</span>
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {s.pantry?.have && <Badge variant="green">In pantry</Badge>}
                        {s.costDelta && s.costDelta.pct <= -10 && <Badge variant="green">Cheaper</Badge>}
                        {kcal !== undefined && kcal <= -25 && <Badge variant="blue">Lighter</Badge>}
                        {s.hops === 2 && <Badge variant="beige">2-step</Badge>}
                        {s.safety.cautions.length > 0 && <Badge variant="amber">Check label</Badge>}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    <ImpactMeter label="Flavour" level={s.flavourImpact} />
                    <ImpactMeter label="Texture" level={s.textureImpact} />
                  </div>
                  <p className="mt-2 text-xs text-savora-brown-500">{s.notes}</p>
                  <button
                    type="button"
                    onClick={() => onPick(s)}
                    aria-pressed={picked}
                    className={cx(
                      'mt-2 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                      picked ? 'bg-savora-green-500 text-white' : 'bg-savora-beige-100 text-savora-brown-700 hover:bg-savora-beige-200'
                    )}
                  >
                    {picked ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Plus className="h-3.5 w-3.5" aria-hidden />}
                    {picked ? 'In your swap basket' : 'Add to swap basket'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="border-t border-savora-beige-200 px-4 py-2.5 text-xs">
          <Link href={searchHref} className="inline-flex items-center gap-1 text-savora-green-600 hover:text-savora-green-700">
            See all options on the Substitutions page <ExternalLink className="h-3 w-3" aria-hidden />
          </Link>
        </div>
      </div>
    </>,
    document.body
  );
}
