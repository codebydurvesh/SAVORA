'use client';

import { CookingPot, Refrigerator, ShoppingBasket } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError } from '@/lib/client/api';
import type { RecipeDTO } from '@/types/recipe';
import { shoppingListApi } from '../client';
import { usePantryMatch } from '../hooks/usePantry';
import { describeExpiry } from '../lib/freshness';
import CookModal from './CookModal';
import { TierBadge } from './FreshnessBar';

function Ring({ have, total }: { have: number; total: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const pct = total > 0 ? have / total : 0;
  return (
    <div className="relative h-16 w-16 shrink-0" role="img" aria-label={`${have} of ${total} ingredients`}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="#e8dcc8" strokeWidth="6" />
        <circle cx="32" cy="32" r={r} fill="none" stroke="#5c7f5c" strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-savora-brown-800">
        {have}/{total}
      </span>
    </div>
  );
}

/**
 * "Pantry check" on the recipe page: "You have 4/7 ingredients" and "Cook this to rescue 2 expiring items".
 * Public page: nothing is fetched (the SWR key is null) until a user is signed in, so guests cost no requests and no 401 refresh.
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const { user, loading } = useAuth();
  const toast = useToast();
  const { data, error, isLoading, mutate } = usePantryMatch(recipe._id, !loading && !!user);
  const [busy, setBusy] = useState(false);
  const [listId, setListId] = useState<string | null>(null);
  const [cooking, setCooking] = useState(false);

  if (loading || !user) return null;
  if (isLoading && !data) return <div className="h-28 animate-pulse rounded-2xl bg-savora-beige-100" aria-label="Checking your pantry" aria-busy="true" />;
  if (error && !data) {
    return (
      <Card className="flex items-center justify-between gap-4 text-sm text-savora-brown-500">
        <span>We could not check your pantry right now.</span>
        <Button size="sm" variant="outline" onClick={() => mutate()}>
          Retry
        </Button>
      </Card>
    );
  }
  if (!data || data.totalCount === 0) return null;

  const addMissing = async () => {
    setBusy(true);
    try {
      const list = await shoppingListApi.generateForRecipe(recipe._id);
      setListId(list._id);
      toast.success('Shopping list ready', 'Anything you already have was left out.');
    } catch (err) {
      toast.error('Could not make the shopping list', err instanceof ApiClientError ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const rescued = data.rescuedItems;
  return (
    <Card className="!p-5" aria-labelledby={`pantry-check-${recipe._id}`}>
      <div className="flex items-start gap-4">
        <Ring have={data.haveCount} total={data.totalCount} />
        <div className="min-w-0 flex-1">
          <h3 id={`pantry-check-${recipe._id}`} className="flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
            <Refrigerator className="h-5 w-5 text-savora-green-600" aria-hidden /> Pantry check
          </h3>
          {data.pantryCount === 0 ? (
            <p className="mt-1 text-sm text-savora-brown-500">Your pantry is empty. Add what you have and we will tell you what you can cook.</p>
          ) : (
            <p className="mt-1 text-savora-brown-700">
              You have <strong>{data.haveCount}/{data.totalCount}</strong> ingredients
              {data.missing.length === 0 && ' - nothing to buy!'}
            </p>
          )}
          {rescued.length > 0 && (
            <p className="mt-1 text-sm font-medium text-savora-green-700">
              Cook this to rescue {rescued.length} expiring {rescued.length === 1 ? 'item' : 'items'}
              <span className="font-normal text-savora-brown-500"> ({rescued.map((r) => `${r.name}, ${describeExpiry(r.daysLeft).toLowerCase()}`).join('; ')})</span>
            </p>
          )}
        </div>
      </div>

      {data.pantryCount > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
          {data.matched.map((m) => (
            <span key={m.ingredient} className="inline-flex items-center gap-1">
              {m.tier && (m.tier === 'critical' || m.tier === 'soon') ? (
                <TierBadge tier={m.tier} label={`✓ ${m.ingredient}${m.needMore ? ' (need more)' : ''}`} />
              ) : (
                <span className="rounded-full bg-savora-green-50 px-2.5 py-1 text-savora-green-700">
                  ✓ {m.ingredient}
                  {m.needMore ? ' (need more)' : ''}
                </span>
              )}
            </span>
          ))}
          {data.missing.map((m) => (
            <span key={m.ingredient} className={`rounded-full px-2.5 py-1 ${m.reason === 'expired' ? 'bg-red-50 text-red-700' : 'bg-savora-beige-100 text-savora-brown-600'}`}>
              ✕ {m.reason === 'expired' ? `Expired: check or discard ${m.ingredient}` : m.reason === 'insufficient' ? `${m.ingredient} (need more)` : m.ingredient}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {data.missing.length > 0 &&
          (listId ? (
            <Button size="sm" variant="secondary" href={`/shopping-list?list=${listId}`}>
              Open shopping list
            </Button>
          ) : (
            <Button size="sm" loading={busy} onClick={addMissing} leftIcon={<ShoppingBasket className="h-4 w-4" />}>
              Add {data.missing.length} missing to shopping list
            </Button>
          ))}
        {data.haveCount > 0 && (
          <Button size="sm" variant="outline" onClick={() => setCooking(true)} leftIcon={<CookingPot className="h-4 w-4" />}>
            I cooked this
          </Button>
        )}
        <Button size="sm" variant="ghost" href="/pantry">
          Open pantry
        </Button>
      </div>
      {cooking && (
        <CookModal
          recipeId={recipe._id}
          title={recipe.title}
          defaultServings={recipe.servings}
          onClose={() => {
            setCooking(false);
            void mutate();
          }}
        />
      )}
    </Card>
  );
}
