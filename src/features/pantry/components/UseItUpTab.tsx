'use client';

import { AlertTriangle, ChefHat, Clock, ShoppingBasket, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, Card, EmptyState, Select, SmartImage, Spinner, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { shoppingListApi } from '../client';
import { TIERS } from '../data/constants';
import { useUseItUp } from '../hooks/usePantry';
import { describeExpiry } from '../lib/freshness';
import type { MissingIngredient, RecipeMatch } from '../types';
import { TierBadge } from './FreshnessBar';

const MISSING_LABEL: Record<MissingIngredient['reason'], string> = {
  absent: 'need',
  expired: 'expired: check or discard',
  insufficient: 'need more',
};

export default function UseItUpTab({ onGoInventory }: { onGoInventory: () => void }) {
  const [maxMissing, setMaxMissing] = useState(3);
  const [respectProfile, setRespectProfile] = useState(true);
  const { data, error, isLoading, mutate } = useUseItUp({ maxMissing, respectProfile });

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-2xl text-savora-brown-600">
          {data?.meta.mode === 'coverage'
            ? 'Nothing is close to expiring, so these are the recipes you can cook with what you already have.'
            : 'Recipes ranked by how much expiring food they rescue, then by how little you need to buy.'}
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-44">
            <Select
              label="Willing to buy"
              value={String(maxMissing)}
              onChange={(e) => setMaxMissing(Number(e.target.value))}
              options={[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 0 ? 'Nothing extra' : `Up to ${n} ${n === 1 ? 'item' : 'items'}` }))}
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 pb-3 text-sm text-savora-brown-600">
            <input type="checkbox" checked={respectProfile} onChange={(e) => setRespectProfile(e.target.checked)} className="h-4 w-4 accent-savora-green-500" />
            Respect my diet and allergies
          </label>
        </div>
      </div>

      {data && data.basket.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center gap-2" aria-label="Items about to expire">
          <span className="text-sm font-medium text-savora-brown-600">Rescuing:</span>
          {data.basket.slice(0, 8).map((b) => (
            <span key={b.itemId} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs" style={{ borderColor: TIERS[b.tier].color }}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: TIERS[b.tier].color }} aria-hidden />
              {b.name} <span className="text-savora-brown-400">{describeExpiry(b.daysLeft).toLowerCase()}</span>
            </span>
          ))}
        </div>
      )}

      {isLoading && !data ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-56 animate-pulse rounded-2xl bg-savora-beige-100" />
          ))}
          <Spinner className="md:col-span-2" />
        </div>
      ) : error && !data ? (
        <EmptyState icon={AlertTriangle} title="We could not work out your recipes" description="Please try again in a moment." action={<Button onClick={() => mutate()}>Try again</Button>} />
      ) : data && data.meta.pantryCount === 0 ? (
        <EmptyState icon={ShoppingBasket} title="Add what you have first" description="Once your pantry has a few items, we will find recipes that use them up before they spoil." action={<Button onClick={onGoInventory}>Go to my pantry</Button>} />
      ) : data && data.recipes.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No recipes match yet"
          description={`Nothing in our recipe book fits your pantry with up to ${maxMissing} missing ${maxMissing === 1 ? 'item' : 'items'}. Allow a few more missing items, switch off the diet filter, or ask the Leftover Chef for an idea.`}
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {data?.recipes.map((r) => (
            <RecipeMatchCard key={r.recipeId} match={r} />
          ))}
        </div>
      )}
    </div>
  );
}

function RecipeMatchCard({ match: m }: { match: RecipeMatch }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [listId, setListId] = useState<string | null>(null);

  const addMissing = async () => {
    setBusy(true);
    try {
      const list = await shoppingListApi.generateForRecipe(m.recipeId);
      setListId(list._id);
      toast.success('Shopping list ready', 'Items you already have were left out.');
    } catch (err) {
      toast.error('Could not make the shopping list', err instanceof ApiClientError ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const parts = [
    { label: 'Rescue', value: m.scoreParts.rescue, weight: '45%' },
    { label: 'Coverage', value: m.scoreParts.coverage, weight: '35%' },
    { label: 'Little to buy', value: m.scoreParts.sparse, weight: '10%' },
    { label: 'Quick', value: m.scoreParts.quick, weight: '10%' },
  ];

  return (
    <Card flush hoverable className="flex flex-col overflow-hidden">
      <div className="flex gap-4 p-4">
        <SmartImage src={m.image} alt={m.title} className="h-24 w-24 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link href={`/recipes/${m.recipeId}`} className="font-serif text-lg font-semibold leading-tight text-savora-brown-800 hover:text-savora-green-600">
              {m.title}
            </Link>
            <Badge variant="green" title="Match score out of 100">
              {Math.round(m.score)}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-savora-brown-600">
            You have {m.haveCount} of {m.totalCount} ingredients
            {m.cookTimeMin > 0 && (
              <span className="ml-2 inline-flex items-center gap-1 text-savora-brown-400">
                <Clock className="h-3.5 w-3.5" aria-hidden /> {m.cookTimeMin} min
              </span>
            )}
          </p>
          {m.rescuedItems.length > 0 && (
            <p className="mt-1.5 text-sm font-medium text-savora-green-700">
              Cook this to rescue {m.rescuedItems.length} expiring {m.rescuedItems.length === 1 ? 'item' : 'items'}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-2 px-4 pb-3">
        {m.rescuedItems.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {m.rescuedItems.map((r) => (
              <TierBadge key={r.itemId} tier={r.tier} label={`${r.name}: ${describeExpiry(r.daysLeft).toLowerCase()}`} />
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 text-xs">
          {m.matched.map((x) => (
            <span key={x.ingredient} className="rounded-full bg-savora-green-50 px-2.5 py-1 text-savora-green-700">
              ✓ {x.ingredient}
              {x.needMore ? ' (need more)' : ''}
            </span>
          ))}
          {m.missing.map((x) => (
            <span key={x.ingredient} className={`rounded-full px-2.5 py-1 ${x.reason === 'expired' ? 'bg-red-50 text-red-700' : 'bg-savora-beige-100 text-savora-brown-600'}`}>
              ✕ {x.ingredient} <span className="opacity-70">({MISSING_LABEL[x.reason]})</span>
            </span>
          ))}
        </div>
        <details className="text-xs text-savora-brown-500">
          <summary className="cursor-pointer select-none hover:text-savora-brown-700">Why this score?</summary>
          <ul className="mt-2 space-y-1.5">
            {parts.map((p) => (
              <li key={p.label} className="grid grid-cols-[7rem_1fr_2rem] items-center gap-2">
                <span>
                  {p.label} <span className="text-savora-brown-300">({p.weight})</span>
                </span>
                <span className="h-1.5 overflow-hidden rounded-full bg-savora-beige-200">
                  <span className="block h-full rounded-full bg-savora-green-500" style={{ width: `${Math.round(p.value * 100)}%` }} />
                </span>
                <span className="text-right tabular-nums">{Math.round(p.value * 100)}</span>
              </li>
            ))}
          </ul>
        </details>
      </div>

      <div className="mt-auto flex flex-wrap gap-2 border-t border-savora-beige-200 p-3">
        <Button size="sm" href={`/recipes/${m.recipeId}`}>
          View recipe
        </Button>
        {m.missing.length > 0 &&
          (listId ? (
            <Button size="sm" variant="secondary" href={`/shopping-list?list=${listId}`}>
              Open shopping list
            </Button>
          ) : (
            <Button size="sm" variant="outline" loading={busy} onClick={addMissing} leftIcon={<ShoppingBasket className="h-4 w-4" />}>
              Add {m.missing.length} missing to list
            </Button>
          ))}
        <Button size="sm" variant="ghost" href={`/discover?mode=chef&ingredients=${encodeURIComponent(m.matched.map((x) => x.ingredient).join(','))}`} leftIcon={<ChefHat className="h-4 w-4" />}>
          Refine in AI Chef
        </Button>
      </div>
    </Card>
  );
}
