'use client';

import { motion } from 'framer-motion';
import { EyeOff, Search, Sparkles, Wand2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { ApiClientError } from '@/lib/client/api';
import { postAiSuggest, postVote, type SubstituteQuery } from '../client';
import { useSubstitutes } from '../hooks/useSubstitutes';
import { CONTEXTS, REASONS, type Context, type ReasonId, type SubstitutesResponse } from '../types';
import EgoGraph from './EgoGraph';
import PopularSwaps from './PopularSwaps';
import RecipePicker, { type PickedRecipe } from './RecipePicker';
import SearchPanel, { type Filters } from './SearchPanel';
import SubstituteCard from './SubstituteCard';
import TransformerPanel from './TransformerPanel';
import { Button, EmptyState, EngineBadge, PageHeader, Tabs, cx, useToast } from './ui';

const EXAMPLES = ['Butter', 'Egg', 'Maida', 'Garlic', 'Buttermilk', 'Honey'];

interface Submitted extends Filters {
  ingredient: string;
}

function readParams(sp: URLSearchParams): Submitted {
  const reason = sp.get('reason') as ReasonId | null;
  const context = sp.get('context') as Context | null;
  return {
    ingredient: (sp.get('ingredient') ?? '').slice(0, 80),
    qty: (sp.get('qty') ?? '').slice(0, 40),
    context: context && (CONTEXTS as readonly string[]).includes(context) ? context : 'auto',
    reason: reason && (REASONS as readonly string[]).includes(reason) ? reason : 'any',
    allergens: (sp.get('allergens') ?? '').split(',').filter(Boolean),
    diet: sp.get('diet') ?? '',
    useProfile: sp.get('profile') !== '0',
  };
}

function toQuery(s: Submitted, recipeId: string | null): SubstituteQuery {
  return {
    ingredient: s.ingredient,
    recipeId: recipeId ?? undefined,
    context: s.context === 'auto' ? undefined : s.context,
    reason: s.reason,
    qty: s.qty.trim() || undefined,
    allergens: s.reason === 'allergy' && s.allergens.length ? s.allergens.join(',') : undefined,
    diet: s.reason === 'diet' && s.diet ? s.diet : undefined,
    useProfile: s.useProfile,
    limit: 10,
  };
}

export default function SubstitutionsPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();

  const tab = sp.get('tab') === 'transform' ? 'transform' : 'find';
  const recipeId = sp.get('recipeId');
  const transformRecipeId = sp.get('recipe') ?? sp.get('recipeId');

  const [filters, setFilters] = useState<Filters>(() => {
    const p = readParams(sp);
    return { qty: p.qty, context: p.context, reason: p.reason, allergens: p.allergens, diet: p.diet, useProfile: p.useProfile };
  });
  const [submitted, setSubmitted] = useState<Submitted | null>(() => {
    const p = readParams(sp);
    return p.ingredient ? p : null;
  });
  const [picked, setPicked] = useState<PickedRecipe | null>(null);

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(sp.toString());
      Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [sp, router, pathname]
  );

  const submit = useCallback(
    (ingredient: string, f: Filters = filters) => {
      const clean = ingredient.trim();
      if (!clean) return;
      const s: Submitted = { ...f, ingredient: clean };
      setSubmitted(s);
      setParams({
        ingredient: clean,
        qty: f.qty.trim() || null,
        context: f.context === 'auto' ? null : f.context,
        reason: f.reason === 'any' ? null : f.reason,
        allergens: f.reason === 'allergy' && f.allergens.length ? f.allergens.join(',') : null,
        diet: f.reason === 'diet' && f.diet ? f.diet : null,
        profile: f.useProfile ? null : '0',
      });
    },
    [filters, setParams]
  );

  const onFilters = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    // chips / selects re-run the current search immediately; typing an amount waits for "Find substitutes"
    const onlyQty = Object.keys(patch).length === 1 && 'qty' in patch;
    if (submitted && !onlyQty) submit(submitted.ingredient, next);
  };

  const query = useMemo(() => (submitted ? toQuery(submitted, recipeId) : null), [submitted, recipeId]);
  const { data, error, loading, validating, mutate } = useSubstitutes(tab === 'find' ? query : null);

  // unknown ingredient -> AI lookup (logged-in users only; auto once per search, plus a manual button)
  const [ai, setAi] = useState<{ key: string; loading: boolean; data?: SubstitutesResponse; error?: string } | null>(null);
  const aiRequested = useRef<string>('');
  const aiKey = query ? JSON.stringify(query) : '';
  const unresolved = Boolean(data && data.resolved === null);

  const askAi = useCallback(async () => {
    if (!submitted) return;
    setAi({ key: aiKey, loading: true });
    try {
      const res = await postAiSuggest({
        ingredient: submitted.ingredient.slice(0, 60),
        context: submitted.context === 'auto' ? undefined : submitted.context,
        reason: submitted.reason,
        qty: submitted.qty.trim() || undefined,
        allergens: submitted.reason === 'allergy' ? submitted.allergens : [],
        diet: submitted.reason === 'diet' && submitted.diet ? submitted.diet : undefined,
        useProfile: submitted.useProfile,
      });
      setAi({ key: aiKey, loading: false, data: res });
    } catch (e) {
      setAi({ key: aiKey, loading: false, error: e instanceof ApiClientError ? e.message : 'The AI lookup failed. Please try again.' });
    }
  }, [submitted, aiKey]);

  useEffect(() => {
    if (unresolved && user && aiRequested.current !== aiKey) {
      aiRequested.current = aiKey;
      void askAi();
    }
  }, [unresolved, user, aiKey, askAi]);

  async function onVote(item: SubstitutesResponse['substitutes'][number], vote: 1 | -1 | 0) {
    if (!data?.resolved) return;
    try {
      await postVote({ from: data.resolved.id, to: item.id, vote, context: data.context });
      await mutate();
    } catch (e) {
      toast.error('Could not save your vote', e instanceof Error ? e.message : undefined);
    }
  }

  const profile = user?.profile;
  const profileSummary = profile
    ? [profile.dietType !== 'none' ? profile.dietType.replace('_', '-') : null, ...profile.allergens.map((a) => `no ${a.replace('_', ' ')}`), ...profile.intolerances.map((i) => `${i}-free`)]
        .filter(Boolean)
        .slice(0, 3)
        .join(', ')
    : undefined;

  const showAi = unresolved || (data && data.substitutes.length === 0);
  const aiForThis = ai && ai.key === aiKey ? ai : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="Ingredient Substitution"
        description="Out of something, allergic, or just curious? Find a safe swap with the right amount, flavour impact and cost."
        badge={data ? <EngineBadge engine="rules" /> : undefined}
      />

      <Tabs
        className="mb-6 max-w-md"
        ariaLabel="Substitution tools"
        active={tab}
        onChange={(id) => setParams({ tab: id === 'find' ? null : id })}
        tabs={[
          { id: 'find', label: 'Find a substitute', icon: <Search className="h-4 w-4" aria-hidden /> },
          { id: 'transform', label: 'Transform a recipe', icon: <Wand2 className="h-4 w-4" aria-hidden /> },
        ]}
      />

      {tab === 'transform' ? (
        <div className="space-y-6">
          <RecipePicker
            selectedId={picked?._id ?? transformRecipeId}
            onSelect={(r) => {
              setPicked(r);
              if (r._id !== transformRecipeId) setParams({ recipe: r._id });
            }}
          />
          {(picked || transformRecipeId) && (
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl bg-white p-6 shadow-soft">
              <h2 className="mb-4 font-serif text-xl font-semibold text-savora-brown-800">
                {picked ? picked.title : 'Loading recipe...'}
                {picked && (
                  <Link href={`/recipes/${picked._id}`} className="link ml-3 text-sm font-normal">
                    View recipe
                  </Link>
                )}
              </h2>
              {picked && <TransformerPanel key={picked._id} recipe={picked} />}
            </motion.div>
          )}
          {!picked && !transformRecipeId && <EmptyState icon={Wand2} title="Pick a recipe to transform" description="Make it vegan, gluten-free, dairy-free, nut-free or lighter, then save your own variant." />}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="min-w-0 space-y-5 lg:col-span-2">
            <SearchPanel
              initialText={submitted?.ingredient ?? ''}
              filters={filters}
              onFilters={onFilters}
              onSubmit={(name) => submit(name)}
              loggedIn={Boolean(user) && !authLoading}
              profileSummary={profileSummary}
            />

            {!submitted && (
              <div className="rounded-2xl bg-white p-8 text-center shadow-soft">
                <Search className="mx-auto mb-3 h-12 w-12 text-savora-brown-300" aria-hidden />
                <h2 className="font-serif text-xl font-semibold text-savora-brown-700">What are you missing?</h2>
                <p className="mx-auto mt-1 max-w-md text-savora-brown-500">Search any ingredient to see ranked swaps with amounts, flavour and texture impact, cost and nutrition.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {EXAMPLES.map((ex) => (
                    <button key={ex} type="button" onClick={() => submit(ex)} className="rounded-full bg-savora-beige-100 px-4 py-2 text-sm text-savora-brown-600 hover:bg-savora-beige-200">
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {submitted && loading && !data && (
              <div className="space-y-4" aria-busy="true" aria-label="Loading substitutes">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-36 animate-pulse rounded-2xl bg-white shadow-soft" />
                ))}
              </div>
            )}

            {submitted && error && !data && (
              <EmptyState
                title="Could not load substitutes"
                description={error.message || 'Something went wrong. Please try again.'}
                action={
                  <Button onClick={() => mutate()} variant="secondary">
                    Try again
                  </Button>
                }
              />
            )}

            {data && (
              <section aria-live="polite" className={cx('space-y-4 transition-opacity', validating && 'opacity-70')}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-savora-brown-500">
                  {data.resolved ? (
                    <>
                      <span>
                        Substitutes for <strong className="font-semibold text-savora-brown-800">{data.resolved.name}</strong>
                      </span>
                      <span className="rounded-full bg-savora-beige-100 px-3 py-1 text-xs">
                        {data.context} {data.contextSource === 'recipe' ? '(from the recipe)' : data.contextSource === 'default' ? '(default)' : ''}
                      </span>
                      {data.meta.constraints.allergens.length + data.meta.constraints.diets.length + data.meta.constraints.intolerances.length > 0 && (
                        <span className="rounded-full bg-savora-green-50 px-3 py-1 text-xs text-savora-green-700">
                          safe for: {[...data.meta.constraints.diets, ...data.meta.constraints.allergens.map((a) => `no ${a.replace('_', ' ')}`), ...data.meta.constraints.intolerances.map((i) => `${i}-free`)].slice(0, 4).join(', ')}
                        </span>
                      )}
                    </>
                  ) : (
                    <span>
                      We do not have <strong className="font-semibold text-savora-brown-800">{data.ingredient}</strong> in the swap graph yet.
                    </span>
                  )}
                </div>

                {data.excluded.length > 0 && <HiddenList excluded={data.excluded} />}

                {data.substitutes.map((s, i) => (
                  <SubstituteCard
                    key={s.id}
                    item={s}
                    index={i}
                    sourceName={data.resolved?.name ?? data.ingredient}
                    context={data.context}
                    qtyLabel={submitted?.qty.trim() || undefined}
                    canVote={Boolean(user) && Boolean(data.resolved)}
                    onVote={onVote}
                    onUse={(it) => submit(it.name)}
                  />
                ))}

                {data.resolved && data.substitutes.length === 0 && (
                  <EmptyState
                    icon={EyeOff}
                    title="No safe substitutes found"
                    description="Everything we know for this ingredient conflicts with your restrictions. Try relaxing a filter or asking the AI."
                  />
                )}

                {showAi && (
                  <AiBlock
                    loggedIn={Boolean(user)}
                    state={aiForThis}
                    onAsk={askAi}
                    context={data.context}
                    sourceName={data.ingredient}
                    onVote={undefined}
                    loginHref={`/login?next=${encodeURIComponent(`${pathname}?${sp.toString()}`)}`}
                  />
                )}
              </section>
            )}
          </div>

          <aside className="min-w-0 space-y-5">
            {data && data.substitutes.length > 0 && <EgoGraph source={data.resolved?.name ?? data.ingredient} items={data.substitutes} onPick={(name) => submit(name)} />}
            <PopularSwaps onPick={(name) => submit(name)} />
          </aside>
        </div>
      )}
    </div>
  );
}

function HiddenList({ excluded }: { excluded: { name: string; reason: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-savora-beige-200 bg-white px-4 py-3 text-sm text-savora-brown-600">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left">
        <EyeOff className="h-4 w-4 text-savora-brown-400" aria-hidden />
        <span>
          {excluded.length} option{excluded.length === 1 ? '' : 's'} hidden for your restrictions
        </span>
        <span className="ml-auto text-xs text-savora-green-600">{open ? 'Hide' : 'Why?'}</span>
      </button>
      {open && (
        <ul className="mt-2 space-y-1 border-t border-savora-beige-200 pt-2 text-savora-brown-500">
          {excluded.map((e) => (
            <li key={e.name}>
              <strong className="font-medium text-savora-brown-700">{e.name}</strong>: {e.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AiBlock({
  loggedIn,
  state,
  onAsk,
  context,
  sourceName,
  loginHref,
}: {
  loggedIn: boolean;
  state: { loading: boolean; data?: SubstitutesResponse; error?: string } | null;
  onAsk: () => void;
  context: Context;
  sourceName: string;
  onVote: undefined;
  loginHref: string;
}) {
  if (!loggedIn) {
    return (
      <div className="rounded-2xl border border-dashed border-savora-beige-400 bg-white p-5 text-sm text-savora-brown-500">
        <Sparkles className="mb-1 h-5 w-5 text-savora-green-600" aria-hidden />
        <Link href={loginHref} className="link font-medium">
          Log in
        </Link>{' '}
        to ask AI for a swap for ingredients that are not in the graph yet.
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {!state && (
        <Button variant="secondary" onClick={onAsk} leftIcon={<Sparkles className="h-4 w-4" aria-hidden />}>
          Ask AI for a swap
        </Button>
      )}
      {state?.loading && (
        <div className="flex items-center gap-3 rounded-2xl bg-white p-5 text-sm text-savora-brown-500 shadow-soft" aria-live="polite">
          <Sparkles className="h-5 w-5 animate-pulse text-savora-green-600" aria-hidden /> Asking AI for a swap...
        </div>
      )}
      {state?.error && (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {state.error}{' '}
          <button className="link" onClick={onAsk}>
            Retry
          </button>
        </div>
      )}
      {state?.data && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-savora-brown-500">
            <EngineBadge engine={state.data.meta.engine} />
            {state.data.meta.engine === 'rules' ? (
              <span>AI is unavailable right now, so these come from the same food family in our graph. Start with a small amount.</span>
            ) : (
              <span>Suggested by AI and re-checked against your restrictions.</span>
            )}
          </div>
          {state.data.excluded.length > 0 && <HiddenList excluded={state.data.excluded} />}
          {state.data.substitutes.length === 0 && <p className="text-sm text-savora-brown-400">No safe suggestions came back. Try a simpler ingredient name.</p>}
          {state.data.substitutes.map((s, i) => (
            <SubstituteCard key={s.id} item={s} index={i} sourceName={sourceName} context={context} canVote={false} />
          ))}
        </>
      )}
    </div>
  );
}
