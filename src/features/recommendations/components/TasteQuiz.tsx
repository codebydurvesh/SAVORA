'use client';

import { Check } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, SmartImage, useToast } from '@/components/ui';
import { cn } from '@/lib/utils';
import { postInteractions } from '../client';
import type { RecItem } from '../types';

/**
 * Cold-start taste quiz: 8 maximally different dishes (farthest-first on content vectors).
 * Picks are stored as `like` events (source `taste_quiz`) so the very next request is personalised.
 */
export default function TasteQuiz({ items, onDone }: { items: RecItem[]; onDone: () => void }) {
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    if (picked.size === 0) return;
    setSaving(true);
    try {
      await postInteractions([...picked].map((recipeId) => ({ recipeId, type: 'like' as const, source: 'taste_quiz' as const })));
      toast.success('Taste saved', 'Your feed is now personalised.');
      onDone();
    } catch {
      toast.error('Could not save your picks', 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="mb-8" aria-labelledby="taste-quiz-title">
      <h2 id="taste-quiz-title" className="font-serif text-xl font-semibold text-savora-brown-800">
        Tell us what you like
      </h2>
      <p className="mb-4 mt-1 text-sm text-savora-brown-500">
        Tap the dishes you would happily eat. Three or more makes the feed noticeably smarter.
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {items.map(({ recipe }) => {
          const on = picked.has(recipe._id);
          return (
            <button
              key={recipe._id}
              type="button"
              onClick={() => toggle(recipe._id)}
              aria-pressed={on}
              className={cn(
                'group relative overflow-hidden rounded-xl text-left ring-2 ring-offset-2 transition',
                on ? 'ring-savora-green-500' : 'ring-transparent hover:ring-savora-beige-300'
              )}
            >
              <SmartImage src={recipe.image.url} alt={recipe.title} className="h-24 w-full object-cover sm:h-28" />
              <span className="block truncate bg-white px-2 py-1.5 text-xs font-medium text-savora-brown-700">{recipe.title}</span>
              {on && (
                <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-savora-green-500 text-white">
                  <Check className="h-4 w-4" aria-hidden />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button onClick={submit} loading={saving} disabled={picked.size === 0}>
          Personalise my feed ({picked.size})
        </Button>
        <button type="button" onClick={onDone} className="text-sm text-savora-brown-400 underline-offset-2 hover:underline">
          Skip for now
        </button>
      </div>
    </Card>
  );
}
