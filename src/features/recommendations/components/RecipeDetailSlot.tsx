'use client';

import { CheckCircle2, ChefHat, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Card, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import type { RecipeDTO } from '@/types/recipe';
import { logInteraction, postInteractions } from '../client';
import { useSimilar } from '../hooks/useRecommendations';
import RecCard, { RecCardSkeleton } from './RecCard';

const DWELL_MS = 5000;

/**
 * "More like this" for the recipe page. Logs an engaged `view` after 5 s and offers "I cooked this".
 * Renders nothing when there is nothing useful to show (errors never break the host page).
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const { user } = useAuth();
  const toast = useToast();
  const { data, error, isLoading } = useSimilar(recipe._id, 4);
  const [cooked, setCooked] = useState(false);
  const [saving, setSaving] = useState(false);
  const userId = user?._id;

  useEffect(() => {
    if (!userId) return;
    const t = window.setTimeout(
      () => logInteraction({ recipeId: recipe._id, type: 'view', source: 'detail', dwellMs: DWELL_MS }),
      DWELL_MS
    );
    return () => window.clearTimeout(t);
  }, [userId, recipe._id]);

  const items = data?.items ?? [];
  if (!isLoading && items.length === 0 && !userId) return null;
  if (error && !userId) return null;

  const markCooked = async () => {
    setSaving(true);
    try {
      await postInteractions([{ recipeId: recipe._id, type: 'cook', source: 'detail' }]);
      setCooked(true);
      toast.success('Nice cooking!', 'We will recommend more dishes like this.');
    } catch {
      toast.error('Could not save that', 'Please try again in a moment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card aria-labelledby="more-like-this">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 id="more-like-this" className="flex items-center gap-2 font-serif text-lg font-semibold text-savora-brown-800">
          <Sparkles className="h-5 w-5 text-savora-green-600" aria-hidden />
          More like this
        </h3>
        {userId && (
          <Button
            size="sm"
            variant={cooked ? 'secondary' : 'outline'}
            onClick={markCooked}
            loading={saving}
            disabled={cooked}
            leftIcon={cooked ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <ChefHat className="h-4 w-4" aria-hidden />}
          >
            {cooked ? 'Cooked' : 'I cooked this'}
          </Button>
        )}
      </div>
      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <RecCardSkeleton key={i} compact />
          ))}
        </div>
      ) : items.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => (
            <RecCard key={item.recipe._id} item={item} source="similar" compact />
          ))}
        </div>
      ) : (
        <p className="text-sm text-savora-brown-500">No similar recipes to suggest yet.</p>
      )}
    </Card>
  );
}
