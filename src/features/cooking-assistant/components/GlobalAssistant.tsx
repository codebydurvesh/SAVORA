'use client';

import { motion } from 'framer-motion';
import { ChefHat, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ASSISTANT_OPEN_EVENT, type AssistantOpenDetail } from '../lib/assistantBus';

// the chat UI, the voice hooks and the knowledge data load only when the panel is first opened
const GlobalPanel = dynamic(() => import('./GlobalPanel'), { ssr: false });

const RECIPE_PATH = /^\/recipes\/([a-fA-F0-9]{24})\/?$/;

/**
 * Floating "ask the assistant" button on every (main) page. Hidden in cook mode (it has its own chat) and on /assistant.
 * On a recipe page it attaches that recipe automatically; RecipeDetailSlot can open it with a prompt through a DOM event.
 * Guests see a login prompt plus a technique lookup instead of the AI chat.
 */
export default function GlobalAssistant() {
  const pathname = usePathname() ?? '';
  const [open, setOpen] = useState(false);
  const [explicit, setExplicit] = useState<{ id: string; title?: string } | null>(null);
  const [prompt, setPrompt] = useState<{ id: number; text: string; send: boolean } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const promptId = useRef(0);

  const routeRecipe = RECIPE_PATH.exec(pathname)?.[1];
  const recipeId = dismissed ? undefined : (explicit?.id ?? routeRecipe);
  const recipeTitle = explicit?.id === recipeId ? explicit?.title : undefined;
  const hidden = pathname.startsWith('/cook') || pathname === '/assistant';

  // navigating away from the recipe drops an explicitly attached recipe and closes nothing else
  useEffect(() => {
    setExplicit(null);
    setPrompt(null);
    setDismissed(false);
  }, [pathname]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<AssistantOpenDetail>).detail ?? {};
      setOpen(true);
      if (d.recipeId) {
        setExplicit({ id: d.recipeId, title: d.recipeTitle });
        setDismissed(false);
      }
      if (d.prompt) setPrompt({ id: ++promptId.current, text: d.prompt, send: !!d.send });
    };
    window.addEventListener(ASSISTANT_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ASSISTANT_OPEN_EVENT, onOpen);
  }, []);

  const close = useCallback(() => setOpen(false), []);

  if (hidden) return null;
  return (
    <>
      {open && (
        <GlobalPanel
          key={recipeId ?? 'general'}
          recipeId={recipeId}
          recipeTitle={recipeTitle}
          onClearRecipe={() => {
            setExplicit(null);
            setDismissed(true);
          }}
          onClose={close}
          initialPrompt={prompt}
        />
      )}
      <motion.button
        type="button"
        onClick={() => setOpen((o) => !o)}
        whileTap={{ scale: 0.94 }}
        aria-label={open ? 'Close the cooking assistant' : 'Open the cooking assistant'}
        aria-expanded={open}
        className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-savora-green-500 text-white shadow-soft-lg transition-colors hover:bg-savora-green-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400 focus-visible:ring-offset-2 sm:bottom-6 sm:right-6"
        data-testid="global-assistant-button"
      >
        {open ? <X className="h-6 w-6" aria-hidden /> : <ChefHat className="h-6 w-6" aria-hidden />}
      </motion.button>
    </>
  );
}
