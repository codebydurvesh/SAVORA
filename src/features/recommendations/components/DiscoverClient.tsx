'use client';

import { ChefHat, Compass, Dna, Flame, Lock, Refrigerator, Shuffle, Sparkles, Undo2, UserRound, Wand2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { AiBadge, Badge, Button, Card, EmptyState, PageHeader, Tabs, useToast, type TabItem } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { postExplain, postInteractions, undoDismiss } from '../client';
import { useForYou } from '../hooks/useRecommendations';
import { SIGNAL_KEYS, type ExplainResponse, type RecItem, type RecMode } from '../types';
import AiChefPanel from './AiChefPanel';
import MoodSearch from './MoodSearch';
import RecCard, { RecCardSkeleton, SIGNAL_META } from './RecCard';
import TasteDna from './TasteDna';
import TasteQuiz from './TasteQuiz';

type TabId = 'for-you' | 'pantry' | 'trending' | 'explore' | 'chef';

const TAB_MODE: Record<Exclude<TabId, 'chef'>, RecMode> = {
  'for-you': 'balanced',
  pantry: 'pantry',
  trending: 'trending',
  explore: 'explore',
};

const TAB_INFO: Record<TabId, { label: string; blurb: string; auth: boolean }> = {
  'for-you': { label: 'For you', blurb: 'Picked from your taste, the cooks like you and what is trending.', auth: false },
  pantry: { label: 'Cook from my pantry', blurb: 'Personalised picks you can make with what you have.', auth: true },
  trending: { label: 'Trending', blurb: 'What the community is cooking right now.', auth: false },
  explore: { label: 'Explore', blurb: 'Step outside your usual: diverse, surprising picks.', auth: true },
  chef: { label: 'AI Chef', blurb: 'Tell the chef what you have and get a brand-new recipe.', auth: true },
};

const TAB_ICON: Record<TabId, ReactElement> = {
  'for-you': <Sparkles className="h-4 w-4" aria-hidden />,
  pantry: <Refrigerator className="h-4 w-4" aria-hidden />,
  trending: <Flame className="h-4 w-4" aria-hidden />,
  explore: <Shuffle className="h-4 w-4" aria-hidden />,
  chef: <ChefHat className="h-4 w-4" aria-hidden />,
};

const isTab = (v: string | null): v is TabId => !!v && v in TAB_INFO;

export default function DiscoverClient() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();

  const [tab, setTab] = useState<TabId>(() => {
    const m = params.get('mode');
    return isTab(m) ? m : params.get('ingredients') ? 'chef' : 'for-you';
  });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<RecItem | null>(null);
  const [quizDone, setQuizDone] = useState(false);
  const [mood, setMood] = useState<{ active: boolean }>({ active: false });
  const [showTaste, setShowTaste] = useState(false);
  const [explained, setExplained] = useState<ExplainResponse | null>(null);
  const [explaining, setExplaining] = useState(false);

  const feedTab = tab === 'chef' ? null : tab;
  const locked = !!feedTab && TAB_INFO[feedTab].auth && !user;
  const { data, error, isLoading, mutate } = useForYou({
    mode: feedTab ? TAB_MODE[feedTab] : 'balanced',
    limit: 12,
    enabled: !!feedTab && !locked,
  });

  const changeTab = (id: string) => {
    if (!isTab(id)) return;
    setTab(id);
    router.replace(`/discover?mode=${id}`, { scroll: false });
  };

  // "Not interested" with a short undo window
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(t);
  }, [undo]);

  const dismiss = useCallback(
    async (item: RecItem) => {
      const id = item.recipe._id;
      setHidden((s) => new Set(s).add(id));
      setUndo(item);
      try {
        await postInteractions([{ recipeId: id, type: 'dismiss', source: 'discover' }]);
      } catch {
        setHidden((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
        setUndo(null);
        toast.error('Could not save that', 'Please try again.');
      }
    },
    [toast]
  );

  const undoLast = async () => {
    if (!undo) return;
    const id = undo.recipe._id;
    setUndo(null);
    setHidden((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    try {
      await undoDismiss(id);
    } catch {
      toast.error('Could not undo', 'Reload the page to refresh your feed.');
    }
  };

  const explain = async (ids: string[]) => {
    setExplaining(true);
    try {
      setExplained(await postExplain(ids));
    } catch {
      toast.error('Could not explain these picks', 'The reasons under each card are still accurate.');
    } finally {
      setExplaining(false);
    }
  };

  const items = useMemo(() => (data?.items ?? []).filter((i) => !hidden.has(i.recipe._id)), [data, hidden]);
  const meta = data?.meta;
  const hiddenByProfile = meta ? meta.filtered.allergen + meta.filtered.diet + meta.filtered.disliked : 0;
  const showQuiz = tab === 'for-you' && !!user && meta?.tier === 'cold' && !!data?.onboarding?.length && !quizDone;
  const info = TAB_INFO[tab];

  const tabs: TabItem[] = (Object.keys(TAB_INFO) as TabId[]).map((id) => ({
    id,
    label: TAB_INFO[id].label,
    icon: TAB_ICON[id],
    badge: id === 'chef' ? <AiBadge /> : undefined,
  }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="Discover"
        description="Recipes picked for your taste, your pantry and your mood."
        badge={
          <Badge variant={tab === 'chef' || mood.active ? 'violet' : 'beige'} title="Which engine produced these results">
            {tab === 'chef' || mood.active ? 'AI + smart rules' : 'Smart rules'}
          </Badge>
        }
      />

      {authLoading ? null : user ? (
        <MoodSearch onActiveChange={(active) => setMood({ active })} onDismissItem={dismiss} hidden={hidden} />
      ) : (
        <Card className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm text-savora-brown-600">
            <Lock className="h-4 w-4 text-savora-brown-400" aria-hidden />
            Log in to use AI mood search, the AI Chef and personalised picks.
          </p>
          <Button href="/login?next=/discover" size="sm">
            Log in
          </Button>
        </Card>
      )}

      {!mood.active && (
        <>
          <Tabs tabs={tabs} active={tab} onChange={changeTab} ariaLabel="Discovery modes" className="mb-2" />
          <p className="mb-6 mt-3 text-sm text-savora-brown-500">{info.blurb}</p>

          {tab === 'chef' ? (
            user ? (
              <AiChefPanel initialIngredients={params.get('ingredients')?.split(',') ?? []} />
            ) : (
              <LockedCard what="the AI Chef" next="/discover?mode=chef" />
            )
          ) : locked ? (
            <LockedCard what={info.label.toLowerCase()} next={`/discover?mode=${tab}`} />
          ) : (
            <>
              {showQuiz && data?.onboarding && (
                <TasteQuiz
                  items={data.onboarding}
                  onDone={() => {
                    setQuizDone(true);
                    void mutate();
                  }}
                />
              )}

              {tab === 'for-you' && !user && !authLoading && (
                <p className="mb-4 rounded-xl bg-savora-beige-100 px-4 py-3 text-sm text-savora-brown-600">
                  You are seeing what is trending.{' '}
                  <Link href="/login?next=/discover" className="link">
                    Log in
                  </Link>{' '}
                  for picks tuned to your taste, diet and pantry.
                </p>
              )}
              {tab === 'pantry' && meta && meta.pantryItems === 0 && (
                <p className="mb-4 rounded-xl bg-sky-50 px-4 py-3 text-sm text-sky-800">
                  Your pantry is empty, so these are general picks.{' '}
                  <Link href="/pantry" className="font-medium underline underline-offset-2">
                    Add what you have
                  </Link>{' '}
                  to see recipes you can cook right now.
                </p>
              )}
              {meta && hiddenByProfile > 0 && items.length > 0 && (
                <p className="mb-4 flex items-center gap-2 text-xs text-savora-brown-400">
                  <UserRound className="h-3.5 w-3.5" aria-hidden />
                  {hiddenByProfile} recipe{hiddenByProfile === 1 ? '' : 's'} hidden by your dietary profile.{' '}
                  <Link href="/dietary" className="underline underline-offset-2">
                    Review
                  </Link>
                </p>
              )}

              {error ? (
                <EmptyState
                  icon={Compass}
                  title="We could not load your picks"
                  description="Something went wrong on our side. Your recipes are safe."
                  action={<Button onClick={() => void mutate()}>Try again</Button>}
                />
              ) : isLoading || authLoading || (!data && !error) ? (
                <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
                  {Array.from({ length: 6 }, (_, i) => (
                    <RecCardSkeleton key={i} />
                  ))}
                </div>
              ) : items.length === 0 ? (
                <EmptyState
                  icon={Compass}
                  title={hiddenByProfile > 0 ? 'Your dietary filters hide everything' : 'Nothing to recommend yet'}
                  description={
                    hiddenByProfile > 0
                      ? 'Every recipe in the catalogue conflicts with your diet, allergens or dislikes. Review your dietary profile or add a recipe of your own.'
                      : 'Like a few recipes or add some of your own, and this page will fill up.'
                  }
                  action={
                    <Button href={hiddenByProfile > 0 ? '/dietary' : '/recipes'}>
                      {hiddenByProfile > 0 ? 'Review dietary profile' : 'Browse recipes'}
                    </Button>
                  }
                />
              ) : (
                <>
                  {tab === 'for-you' && user && (
                    <div className="mb-4 flex flex-wrap items-center gap-3">
                      <Button
                        size="sm"
                        variant="outline"
                        loading={explaining}
                        onClick={() => void explain(items.slice(0, 6).map((i) => i.recipe._id))}
                        leftIcon={<Wand2 className="h-4 w-4" aria-hidden />}
                      >
                        Explain my top picks
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setShowTaste((v) => !v)} aria-expanded={showTaste} leftIcon={<Dna className="h-4 w-4" aria-hidden />}>
                        {showTaste ? 'Hide taste DNA' : 'Show taste DNA'}
                      </Button>
                      {explained && (explained.meta.engine === 'ai' ? <AiBadge /> : <Badge variant="beige">Smart rules</Badge>)}
                    </div>
                  )}
                  {showTaste && tab === 'for-you' && user && <TasteDna />}
                  <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((item) => (
                      <RecCard
                        key={item.recipe._id}
                        item={item}
                        source="discover"
                        actions={!!user}
                        onDismiss={dismiss}
                        explanation={explained?.explanations[item.recipe._id]}
                      />
                    ))}
                  </div>
                  {meta && <HowItWorks meta={meta} />}
                </>
              )}
            </>
          )}
        </>
      )}

      {undo && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-savora-beige-300 bg-white px-4 py-3 text-sm shadow-soft-lg"
        >
          <span className="max-w-[14rem] truncate text-savora-brown-600">Hidden: {undo.recipe.title}</span>
          <button type="button" onClick={undoLast} className="inline-flex items-center gap-1 font-medium text-savora-green-600 hover:text-savora-green-700">
            <Undo2 className="h-4 w-4" aria-hidden /> Undo
          </button>
        </div>
      )}
    </div>
  );
}

function LockedCard({ what, next }: { what: string; next: string }) {
  return (
    <EmptyState
      icon={Lock}
      title="Log in to unlock this"
      description={`Sign in to use ${what}. Your taste, pantry and dietary profile make it personal.`}
      action={<Button href={`/login?next=${encodeURIComponent(next)}`}>Log in</Button>}
    />
  );
}

/** Transparency panel: the effective signal weights behind this feed. */
function HowItWorks({ meta }: { meta: NonNullable<ReturnType<typeof useForYou>['data']>['meta'] }) {
  return (
    <details className="mt-8 rounded-2xl bg-white p-5 text-sm shadow-soft">
      <summary className="cursor-pointer font-medium text-savora-brown-700">How this feed is built</summary>
      <p className="mt-3 text-savora-brown-500">
        A hybrid of taste similarity (TF-IDF), cooks-like-you filtering, gravity-decayed popularity, your pantry and a bonus for new recipes. Allergens and diet are always hard filters.
        {meta.tier === 'cold' && ' You have no history yet, so popularity and discovery carry most of the weight.'}
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {SIGNAL_KEYS.map((k) => (
          <li key={k} className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-savora-brown-600">{SIGNAL_META[k].label}</span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-savora-beige-100">
              <span className={`block h-full ${SIGNAL_META[k].bar}`} style={{ width: `${Math.round(meta.weights[k] * 100)}%` }} />
            </span>
            <span className="w-9 text-right tabular-nums text-savora-brown-400">{Math.round(meta.weights[k] * 100)}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-savora-brown-400">
        {meta.candidates} candidates considered · confidence {Math.round(meta.confidence * 100)}%
      </p>
    </details>
  );
}
