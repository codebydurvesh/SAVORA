'use client';

import { AlertTriangle, ChefHat, Clock, RefreshCw, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AiBadge, Badge, Button, Card, EmptyState, Input, Select, Spinner } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { pantryApi } from '../client';
import { TIERS } from '../data/constants';
import { describeExpiry } from '../lib/freshness';
import type { ChefResult, PantryItemDTO } from '../types';
import { TierBadge } from './FreshnessBar';

const FALLBACK_NOTE = (reason?: string): string | null => {
  if (!reason) return null;
  if (reason === 'ai_unavailable') return 'AI is unavailable right now, so this is the best-matching recipe from SAVORA.';
  if (reason.startsWith('ai_rejected')) return 'The AI idea did not fit your diet or allergies, so we picked a safe recipe from SAVORA instead.';
  if (reason === 'ai_ignored_pantry') return 'The AI idea did not use your items, so we picked a SAVORA recipe that does.';
  return null;
};

export default function ChefTab({ items, loading, onGoInventory }: { items: PantryItemDTO[] | undefined; loading: boolean; onGoInventory: () => void }) {
  const usable = (items ?? []).filter((i) => i.daysLeft >= 0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [servings, setServings] = useState('2');
  const [maxMinutes, setMaxMinutes] = useState('');
  const [extra, setExtra] = useState('');
  const [rulesOnly, setRulesOnly] = useState(false);
  const [result, setResult] = useState<ChefResult | null>(null);
  const [cooking, setCooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const variant = useRef(0);
  const seeded = useRef(false);

  // preselect the six items that expire first
  useEffect(() => {
    if (seeded.current || !items || items.length === 0) return;
    seeded.current = true;
    setSelected(new Set(items.filter((i) => i.daysLeft >= 0).slice(0, 6).map((i) => i._id)));
  }, [items]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else if (next.size < 8) next.add(id);
      return next;
    });

  const create = async (regenerate = false) => {
    variant.current = regenerate ? Math.min(9, variant.current + 1) : 0;
    setCooking(true);
    setError(null);
    try {
      const res = await pantryApi.chef({
        itemIds: [...selected],
        servings: Number(servings),
        ...(maxMinutes ? { maxMinutes: Number(maxMinutes) } : {}),
        ...(extra.trim() ? { extra: extra.trim() } : {}),
        variant: variant.current,
        forceRules: rulesOnly,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The chef is having a moment. Please try again.');
    } finally {
      setCooking(false);
    }
  };

  if (loading && !items) return <Spinner className="py-16" />;
  if (usable.length === 0) {
    return (
      <EmptyState
        icon={ChefHat}
        title="Nothing for the chef to work with"
        description="Add some food that has not expired yet and the Leftover Chef will invent a recipe around whatever is about to go."
        action={<Button onClick={onGoInventory}>Go to my pantry</Button>}
      />
    );
  }

  const note = result ? FALLBACK_NOTE(result.meta.fallbackReason) : null;
  return (
    <div className="grid gap-8 lg:grid-cols-[22rem_1fr]">
      <Card className="h-fit">
        <h2 className="mb-1 font-serif text-xl font-semibold text-savora-brown-800">Cook with these first</h2>
        <p className="mb-4 text-sm text-savora-brown-500">Pick up to 8 items. The soonest to expire are already chosen.</p>
        <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Items to use">
          {usable.map((i) => {
            const on = selected.has(i._id);
            return (
              <button
                key={i._id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(i._id)}
                className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors', on ? 'border-savora-green-500 bg-savora-green-50 text-savora-green-800' : 'border-savora-beige-300 text-savora-brown-600 hover:bg-savora-beige-100')}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: TIERS[i.tier].color }} aria-hidden />
                {i.name}
                <span className="text-xs opacity-60">{describeExpiry(i.daysLeft).toLowerCase()}</span>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Select label="Servings" value={servings} onChange={(e) => setServings(e.target.value)} options={[1, 2, 3, 4, 6, 8].map((n) => String(n))} />
          <Select label="Time limit" value={maxMinutes} placeholder="Any" onChange={(e) => setMaxMinutes(e.target.value)} options={[{ value: '15', label: '15 min' }, { value: '30', label: '30 min' }, { value: '45', label: '45 min' }, { value: '60', label: '1 hour' }]} />
        </div>
        <div className="mt-3">
          <Input label="Anything else? (optional)" value={extra} maxLength={200} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. something spicy, no frying" />
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-savora-brown-600">
          <input type="checkbox" checked={rulesOnly} onChange={(e) => setRulesOnly(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
          Smart rules only (no AI)
        </label>
        <Button className="mt-5 w-full" onClick={() => create(false)} loading={cooking} disabled={selected.size === 0} leftIcon={<Sparkles className="h-4 w-4" />}>
          Create a recipe
        </Button>
      </Card>

      <div aria-live="polite">
        {cooking ? (
          <Card className="flex flex-col items-center gap-3 py-16 text-savora-brown-500">
            <Spinner size="lg" />
            <p>Your Leftover Chef is thinking…</p>
          </Card>
        ) : error ? (
          <EmptyState icon={AlertTriangle} title="That did not work" description={error} action={<Button onClick={() => create(false)}>Try again</Button>} />
        ) : !result ? (
          <Card className="py-16 text-center">
            <ChefHat className="mx-auto mb-4 h-14 w-14 text-savora-brown-300" aria-hidden />
            <h3 className="font-serif text-xl font-semibold text-savora-brown-700">Ready when you are</h3>
            <p className="mx-auto mt-2 max-w-md text-savora-brown-500">The chef invents one recipe around the food that is about to expire. Nothing is saved: it is a one-off idea.</p>
          </Card>
        ) : (
          <ChefResultView result={result} note={note} onRegenerate={() => create(true)} items={usable} />
        )}
      </div>
    </div>
  );
}

function ChefResultView({ result, note, onRegenerate, items }: { result: ChefResult; note: string | null; onRegenerate: () => void; items: PantryItemDTO[] }) {
  const r = result.recipe;
  const names = result.rescued.map((x) => x.name);
  return (
    <div className="space-y-6">
      {r ? (
        <Card>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {result.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige">Smart rules</Badge>}
            {r.recipeId && <Badge variant="green">From the SAVORA recipe book</Badge>}
          </div>
          <h2 className="font-serif text-2xl font-bold text-savora-brown-800 sm:text-3xl">{r.title}</h2>
          {r.description && <p className="mt-2 text-savora-brown-600">{r.description}</p>}
          <p className="mt-3 flex flex-wrap items-center gap-4 text-sm text-savora-brown-500">
            <span className="inline-flex items-center gap-1">
              <Users className="h-4 w-4" aria-hidden /> Serves {r.servings}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="h-4 w-4" aria-hidden /> {r.prepTime + r.cookTime} min
            </span>
          </p>
          {note && <p className="mt-4 rounded-xl bg-savora-beige-100 p-3 text-sm text-savora-brown-600">{note}</p>}
          {result.rescued.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-sm font-medium text-savora-green-700">Rescues {result.rescued.length} {result.rescued.length === 1 ? 'item' : 'items'}:</p>
              <div className="flex flex-wrap gap-1.5">
                {result.rescued.map((x) => (
                  <TierBadge key={x.itemId} tier={x.tier} label={`${x.name}: ${describeExpiry(x.daysLeft).toLowerCase()}`} />
                ))}
              </div>
            </div>
          )}
          <div className="mt-6 grid gap-8 md:grid-cols-[1fr_1.4fr]">
            <div>
              <h3 className="mb-2 font-serif text-lg font-semibold text-savora-brown-800">Ingredients</h3>
              <ul className="space-y-1.5 text-sm">
                {r.ingredients.map((i) => (
                  <li key={`${i.name}-${i.quantity}`} className="flex gap-2">
                    <span className={i.fromPantry ? 'text-savora-green-600' : 'text-savora-brown-400'} aria-label={i.fromPantry ? 'in your pantry' : 'you may need to buy'}>
                      {i.fromPantry ? '✓' : '+'}
                    </span>
                    <span className="text-savora-brown-700">
                      {i.quantity && <span className="text-savora-brown-500">{i.quantity} </span>}
                      {i.name}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-2 font-serif text-lg font-semibold text-savora-brown-800">Method</h3>
              <ol className="space-y-3 text-sm text-savora-brown-700">
                {r.steps.map((s, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-savora-green-50 text-xs font-semibold text-savora-green-700">{i + 1}</span>
                    <span>{s}</span>
                  </li>
                ))}
              </ol>
              {r.tip && <p className="mt-4 rounded-xl bg-savora-green-50 p-3 text-sm text-savora-green-800">Tip: {r.tip}</p>}
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2 border-t border-savora-beige-200 pt-4">
            <Button variant="outline" size="sm" onClick={onRegenerate} leftIcon={<RefreshCw className="h-4 w-4" />}>
              Another idea
            </Button>
            {r.recipeId && (
              <Button size="sm" href={`/recipes/${r.recipeId}`}>
                Open full recipe
              </Button>
            )}
            <Button variant="ghost" size="sm" href={`/discover?mode=chef&ingredients=${encodeURIComponent(names.length ? names.join(',') : items.slice(0, 5).map((i) => i.name).join(','))}`} leftIcon={<ChefHat className="h-4 w-4" />}>
              Refine in AI Chef
            </Button>
          </div>
        </Card>
      ) : (
        <EmptyState
          icon={ChefHat}
          title="No recipe found for these items"
          description={note ?? 'Try selecting different items, or add a few more ingredients to your pantry. If AI is available, it can invent something for almost anything.'}
          action={<Button variant="outline" onClick={onRegenerate}>Try again</Button>}
        />
      )}

      {result.alternatives.length > 1 && (
        <div>
          <h3 className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">Similar recipes from SAVORA</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {result.alternatives.filter((a) => a.recipeId !== r?.recipeId).map((a) => (
              <li key={a.recipeId}>
                <Link href={`/recipes/${a.recipeId}`} className="block rounded-xl border border-savora-beige-200 bg-white p-4 hover:shadow-soft">
                  <p className="font-medium text-savora-brown-800">{a.title}</p>
                  <p className="text-sm text-savora-brown-500">
                    {a.haveCount}/{a.totalCount} ingredients{a.rescuedItems.length ? ` · rescues ${a.rescuedItems.length}` : ''}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
