'use client';

import { ChefHat, History, MessageSquarePlus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, PageHeader } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { deleteSession, listSessions } from '../client';
import { GENERAL_PROMPTS } from '../data/quickPrompts';
import { useAssistantChat } from '../hooks/useAssistantChat';
import { toAssistantProfile, toCookRecipe } from '../lib/adapt';
import { buildQuickPrompts } from '../lib/quickPrompts';
import { answerWithRules } from '../lib/rulesEngine';
import type { CookRecipe, SessionSummary } from '../types';
import ChatPanel from './ChatPanel';
import TechniqueLookup from './TechniqueLookup';

const HEX24 = /^[a-fA-F0-9]{24}$/;

/** /assistant: standalone chat with conversation history. `?recipe=<id>` attaches a recipe (the "Ask about this recipe" link). */
export default function AssistantPage() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const authed = !!user;
  const recipeParam = params.get('recipe');
  const recipeId = recipeParam && HEX24.test(recipeParam) ? recipeParam : undefined;

  const [recipe, setRecipe] = useState<CookRecipe | null>(null);
  const [resume, setResume] = useState(true);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const chat = useAssistantChat({ surface: 'page', recipeId, enabled: authed, resume });
  const profile = useMemo(() => (user ? toAssistantProfile(user.profile) : null), [user]);

  // best-effort: the recipe's title for the chip and its data for guests' local answers
  useEffect(() => {
    setRecipe(null);
    if (!recipeId) return;
    let cancelled = false;
    apiFetch<{ recipe: Parameters<typeof toCookRecipe>[0] }>(`/recipes/${recipeId}`)
      .then((d) => !cancelled && setRecipe(toCookRecipe(d.recipe)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [recipeId]);

  const refreshHistory = useCallback(async () => {
    if (!authed) return;
    try {
      const data = await listSessions({ limit: 40 });
      setSessions(data.sessions);
      setHistoryError(null);
    } catch {
      setHistoryError('Could not load your conversations.');
    }
  }, [authed]);

  const idle = chat.status === 'idle';
  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory, chat.sessionId, idle]);

  const newChat = () => {
    setResume(false);
    chat.reset();
    setHistoryOpen(false);
    if (recipeId) router.replace('/assistant');
  };
  const remove = async (id: string) => {
    try {
      await deleteSession(id);
      setSessions((s) => s.filter((x) => x._id !== id));
      if (chat.sessionId === id) chat.reset();
    } catch {
      setHistoryError('Could not delete that conversation.');
    }
  };

  const prompts = useMemo(() => (recipe ? buildQuickPrompts(recipe, 0, 4) : GENERAL_PROMPTS.slice(0, 5)), [recipe]);
  const activeTitle = sessions.find((s) => s._id === chat.sessionId)?.recipeTitle ?? recipe?.title;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="Cooking Assistant"
        description="Ask about substitutions, timings, techniques, doneness and storage. It knows your recipe and your allergies."
        badge={authed ? undefined : <span className="rounded-full bg-savora-beige-200 px-3 py-1 text-xs font-medium text-savora-brown-600">Guest mode</span>}
        actions={
          <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setHistoryOpen((o) => !o)} leftIcon={<History className="h-4 w-4" />}>
            {authed ? 'History' : 'Look up a term'}
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <aside className={cn('space-y-3', historyOpen ? 'block' : 'hidden lg:block')} aria-label="Conversations">
          {authed ? (
            <>
              <Button className="w-full" onClick={newChat} leftIcon={<MessageSquarePlus className="h-4 w-4" />}>New chat</Button>
              {historyError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{historyError}</p>}
              {sessions.length === 0 && !historyError ? (
                <p className="rounded-xl bg-white p-4 text-sm text-savora-brown-500 shadow-soft">Your conversations will appear here.</p>
              ) : (
                <ul className="space-y-1.5">
                  {sessions.map((s) => (
                    <li key={s._id}>
                      <div className={cn('group flex items-start gap-1 rounded-xl border px-3 py-2.5 transition-colors', chat.sessionId === s._id ? 'border-savora-green-300 bg-savora-green-50' : 'border-savora-beige-200 bg-white hover:bg-savora-beige-50')}>
                        <button type="button" onClick={() => { void chat.loadSession(s._id); setHistoryOpen(false); }} className="min-w-0 flex-1 text-left">
                          <span className="block truncate font-medium text-savora-brown-700">{s.title}</span>
                          <span className="block truncate text-xs text-savora-brown-400">{s.recipeTitle ? `${s.recipeTitle} - ` : ''}{s.preview || 'Empty chat'}</span>
                        </button>
                        <button type="button" onClick={() => void remove(s._id)} aria-label={`Delete conversation ${s.title}`} className="rounded p-1 text-savora-brown-300 hover:bg-red-50 hover:text-red-500">
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <TechniqueLookup />
          )}
        </aside>

        <Card flush className="flex h-[calc(100vh-15rem)] min-h-[480px] flex-col overflow-hidden">
          <div className="flex items-center gap-3 border-b border-savora-beige-200 px-4 py-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-savora-green-100 text-savora-green-600"><ChefHat className="h-5 w-5" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <p className="font-serif text-lg font-semibold text-savora-brown-800">{chat.sessionId ? 'Conversation' : 'New conversation'}</p>
              {(recipeId || activeTitle) && (
                <p className="flex items-center gap-1 truncate text-xs text-savora-green-700">
                  <span className="truncate">Talking about: {activeTitle ?? 'this recipe'}</span>
                  {recipeId && (
                    <Link href="/assistant" onClick={() => setResume(false)} aria-label="Remove the recipe context" className="rounded p-0.5 hover:bg-savora-green-50"><X className="h-3 w-3" aria-hidden /></Link>
                  )}
                </p>
              )}
            </div>
          </div>
          <ChatPanel
            chat={chat}
            prompts={prompts}
            guestAnswer={(q) => answerWithRules(q, { recipe, factor: 1, profile })}
            emptyTitle={recipe ? `Questions about ${recipe.title}?` : 'What are you cooking?'}
            emptyText="Try a quick question below, or ask in your own words. In guest mode I answer from my built-in cooking notes."
            placeholder={recipe ? `Ask about ${recipe.title}...` : 'Ask a cooking question...'}
          />
        </Card>
      </div>
    </div>
  );
}
