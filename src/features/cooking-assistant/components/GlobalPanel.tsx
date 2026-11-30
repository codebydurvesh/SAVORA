'use client';

import { ChefHat, Plus, X } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { GENERAL_PROMPTS, RECIPE_PROMPTS } from '../data/quickPrompts';
import { useAssistantChat } from '../hooks/useAssistantChat';
import ChatPanel from './ChatPanel';
import TechniqueLookup from './TechniqueLookup';

/** The floating chat card (lazy-loaded by GlobalAssistant so it costs nothing until opened). */
export default function GlobalPanel({
  recipeId,
  recipeTitle,
  onClearRecipe,
  onClose,
  initialPrompt,
}: {
  recipeId?: string;
  recipeTitle?: string;
  onClearRecipe: () => void;
  onClose: () => void;
  initialPrompt: { id: number; text: string; send: boolean } | null;
}) {
  const { user } = useAuth();
  const chat = useAssistantChat({ surface: 'global', recipeId, enabled: !!user });
  const prompts = useMemo(() => (recipeId ? RECIPE_PROMPTS : GENERAL_PROMPTS.slice(0, 4)), [recipeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label="Cooking assistant"
      className="fixed inset-x-0 bottom-0 z-50 flex h-[78vh] flex-col overflow-hidden rounded-t-3xl border border-savora-beige-200 bg-savora-cream shadow-soft-lg sm:inset-x-auto sm:bottom-24 sm:right-6 sm:h-[560px] sm:w-[390px] sm:rounded-3xl"
      data-testid="global-assistant-panel"
    >
      <div className="flex items-center gap-3 border-b border-savora-beige-200 bg-white px-4 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-savora-green-100 text-savora-green-600">
          <ChefHat className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-serif text-lg font-semibold leading-tight text-savora-brown-800">Cooking assistant</p>
          {recipeId ? (
            <p className="flex items-center gap-1 truncate text-xs text-savora-green-700">
              <span className="truncate">Asking about {recipeTitle ?? 'this recipe'}</span>
              <button type="button" onClick={onClearRecipe} aria-label="Stop using this recipe as context" className="rounded p-0.5 hover:bg-savora-green-50">
                <X className="h-3 w-3" aria-hidden />
              </button>
            </p>
          ) : (
            <p className="text-xs text-savora-brown-400">Substitutions, timings, techniques</p>
          )}
        </div>
        {user && (
          <button type="button" onClick={chat.reset} aria-label="Start a new chat" title="New chat" className="rounded-lg p-2 text-savora-brown-500 hover:bg-savora-beige-100">
            <Plus className="h-5 w-5" aria-hidden />
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Close the assistant" className="rounded-lg p-2 text-savora-brown-500 hover:bg-savora-beige-100">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <ChatPanel
        chat={chat}
        prompts={prompts}
        guestExtras={<TechniqueLookup />}
        initialPrompt={initialPrompt}
        emptyTitle={recipeId ? 'Ask about this recipe' : 'What are you cooking?'}
        emptyText={recipeId ? 'Substitutions, scaling, make-ahead tips and doneness cues.' : 'Ask for a swap, a timing, a technique or a storage tip.'}
      />
    </div>
  );
}
