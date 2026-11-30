'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check, RefreshCw, Save, Sparkles, Undo2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Card, EmptyState, Input, Select, Textarea, useToast } from '@/components/ui';
import { ApiClientError } from '@/lib/client/api';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/utils';
import {
  ACTIVITY_LEVELS,
  ALLERGEN_IDS,
  ALLERGEN_META,
  COMMON_DISLIKES,
  COOKING_SKILLS,
  CUISINES,
  DIET_META,
  DIET_ORDER,
  HEALTH_GOALS,
  INTOLERANCES,
  intoleranceLabel,
} from '../data/allergen-meta';
import { suggestProfile } from '../client';
import { useProfile } from '../hooks/useProfile';
import { diffProfile, isPristine } from '../lib/profile';
import type { ProfilePatch } from '../lib/profile';
import type { AllergenId, DietId, ProfileDTO } from '../types';
import { Chip, Disclaimer, EngineBadge, Skeleton } from './ui';

const STEPS = ['Diet', 'Allergens', 'Intolerances & dislikes', 'Cuisine & cooking', 'Goals & budget', 'Review'] as const;

const toggle = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** A pressable tile / chip (`aria-pressed`) used by every selection step. */
function Tile({ pressed, onClick, children, className }: { pressed: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'rounded-xl border-2 px-3 py-3 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400',
        pressed ? 'border-savora-green-500 bg-savora-green-50 text-savora-green-800' : 'border-savora-beige-300 bg-white text-savora-brown-600 hover:border-savora-brown-300',
        className
      )}
    >
      {children}
    </button>
  );
}

/** Free-text chips: Enter or comma adds, the x removes. */
function TagInput({ label, values, onChange, placeholder, max = 30 }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; max?: number }) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (v && values.length < max && !values.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...values, v]);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add();
    } else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
  };
  return (
    <div>
      <Input label={label} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={add} placeholder={placeholder} maxLength={40} />
      {values.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={label}>
          {values.map((v) => (
            <li key={v}>
              <Chip tone="green" className="pr-1.5">
                {intoleranceLabel(v)}
                <button type="button" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`} className="rounded-full p-0.5 hover:bg-savora-green-100">
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </Chip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const numOrUndef = (s: string): number | undefined => {
  if (s.trim() === '') return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};

function Heading({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-5">
      <h3 className="text-xl font-serif font-semibold text-savora-brown-800">{title}</h3>
      {hint && <p className="mt-1 text-sm text-savora-brown-500">{hint}</p>}
    </div>
  );
}

interface StepProps {
  draft: ProfileDTO;
  set: (patch: Partial<ProfileDTO>) => void;
  errors: Record<string, string[]>;
}

function StepDiet({ draft, set }: StepProps) {
  const options: { id: DietId | 'none'; label: string; description: string }[] = [
    { id: 'none', label: 'No restriction', description: 'I eat everything.' },
    ...DIET_ORDER.map((d) => ({ id: d, label: DIET_META[d].label, description: DIET_META[d].description })),
  ];
  return (
    <>
      <Heading title="What is your diet?" hint="Recipes that break it are flagged, and the Safe for me browser hides them." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="Diet">
        {options.map((o) => (
          <Tile key={o.id} pressed={draft.dietType === o.id} onClick={() => set({ dietType: o.id })}>
            <span className="block font-semibold">{o.label}</span>
            <span className="mt-0.5 block text-xs opacity-80">{o.description}</span>
          </Tile>
        ))}
      </div>
    </>
  );
}

function StepAllergens({ draft, set }: StepProps) {
  const toggleAllergen = (id: AllergenId) => set({ allergens: toggle(draft.allergens, id) });
  return (
    <>
      <Heading title="Which allergens must we protect you from?" hint="These are hard filters everywhere. We also look for hidden forms: ghee, casein and paneer for milk; maida and sooji for gluten; tahini for sesame." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" role="group" aria-label="Allergens">
        {ALLERGEN_IDS.map((id) => (
          <Tile key={id} pressed={draft.allergens.includes(id)} onClick={() => toggleAllergen(id)} className="flex flex-col gap-1">
            <span className="text-2xl" aria-hidden>
              {ALLERGEN_META[id].icon}
            </span>
            <span className="font-semibold">{ALLERGEN_META[id].label}</span>
            <span className="text-[11px] leading-tight opacity-75">{ALLERGEN_META[id].hides}</span>
          </Tile>
        ))}
      </div>
      <p className="mt-3 text-sm text-savora-brown-500">{draft.allergens.length === 0 ? 'No allergens selected.' : `${draft.allergens.length} selected.`}</p>
    </>
  );
}

function StepIntolerances({ draft, set }: StepProps) {
  const known = INTOLERANCES.map((i) => i.id);
  const custom = draft.intolerances.filter((i) => !known.includes(i));
  const suggestions = COMMON_DISLIKES.filter((d) => !draft.dislikedIngredients.some((x) => x.toLowerCase() === d.toLowerCase()));
  return (
    <>
      <Heading title="Intolerances and dislikes" hint="Intolerances are soft: they lower a recipe's score and add a caution, but never hide it unless you turn on strict mode in Safe for me. Dislikes hide recipes in Safe for me." />
      <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Intolerances</h4>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Intolerances">
        {INTOLERANCES.map((i) => (
          <Tile key={i.id} pressed={draft.intolerances.includes(i.id)} onClick={() => set({ intolerances: toggle(draft.intolerances, i.id) })} className="!py-2">
            <span className="font-medium">{i.label}</span> <span className="text-xs opacity-70">{i.hint}</span>
          </Tile>
        ))}
      </div>
      <TagInput label="Other intolerance (press Enter)" values={custom} onChange={(v) => set({ intolerances: [...draft.intolerances.filter((i) => known.includes(i)), ...v] })} placeholder="e.g. citrus" />

      <h4 className="mb-2 mt-6 text-sm font-semibold text-savora-brown-700">Ingredients you dislike</h4>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {suggestions.slice(0, 12).map((d) => (
          <button key={d} type="button" onClick={() => set({ dislikedIngredients: [...draft.dislikedIngredients, d] })} className="rounded-full border border-dashed border-savora-brown-300 px-3 py-1 text-xs text-savora-brown-500 hover:bg-savora-beige-100">
            + {d}
          </button>
        ))}
      </div>
      <TagInput label="Add a dislike (press Enter)" values={draft.dislikedIngredients} onChange={(v) => set({ dislikedIngredients: v })} placeholder="e.g. bitter gourd" />
    </>
  );
}

function StepCuisine({ draft, set }: StepProps) {
  return (
    <>
      <Heading title="Cuisines and cooking" hint="Used to personalise suggestions and meal plans." />
      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Cuisines">
        {CUISINES.map((c) => (
          <Tile key={c} pressed={draft.cuisinePreferences.includes(c)} onClick={() => set({ cuisinePreferences: toggle(draft.cuisinePreferences, c) })} className="!py-2">
            {c}
          </Tile>
        ))}
      </div>
      <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Cooking skill</h4>
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Cooking skill">
        {COOKING_SKILLS.map((s) => (
          <Tile key={s.id} pressed={draft.cookingSkill === s.id} onClick={() => set({ cookingSkill: s.id })}>
            {s.label}
          </Tile>
        ))}
      </div>
    </>
  );
}

function StepGoals({ draft, set, errors }: StepProps) {
  const err = (k: string) => errors[k]?.[0];
  return (
    <>
      <Heading title="Goals, household and budget" />
      <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Health goal</h4>
      <div className="mb-6 grid gap-3 sm:grid-cols-4" role="radiogroup" aria-label="Health goal">
        {HEALTH_GOALS.map((g) => (
          <Tile key={g.id} pressed={draft.healthGoal === g.id} onClick={() => set({ healthGoal: g.id })}>
            {g.label}
          </Tile>
        ))}
      </div>

      <div className="mb-6 grid gap-6 sm:grid-cols-2">
        <div>
          <span className="label">Household size</span>
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" aria-label="Fewer people" onClick={() => set({ householdSize: Math.max(1, draft.householdSize - 1) })}>
              -
            </Button>
            <span className="w-10 text-center text-xl font-semibold text-savora-brown-800" aria-live="polite">
              {draft.householdSize}
            </span>
            <Button variant="outline" size="sm" aria-label="More people" onClick={() => set({ householdSize: Math.min(30, draft.householdSize + 1) })}>
              +
            </Button>
          </div>
        </div>
        <div>
          <Input
            label={`Weekly food budget (${draft.weeklyBudget != null ? formatCurrency(draft.weeklyBudget) : 'not set'})`}
            type="number"
            inputMode="numeric"
            min={0}
            max={100000}
            step={100}
            value={draft.weeklyBudget ?? ''}
            onChange={(e) => set({ weeklyBudget: numOrUndef(e.target.value) })}
            error={err('weeklyBudget')}
            placeholder="e.g. 2500"
          />
          <input
            type="range"
            min={500}
            max={10000}
            step={100}
            value={draft.weeklyBudget ?? 2500}
            onChange={(e) => set({ weeklyBudget: Number(e.target.value) })}
            aria-label="Weekly budget slider"
            className="mt-2 w-full accent-savora-green-600"
          />
        </div>
      </div>

      <h4 className="mb-1 text-sm font-semibold text-savora-brown-700">Body stats (optional)</h4>
      <p className="mb-3 text-sm text-savora-brown-500">
        {draft.dailyCalorieTarget != null ? `Your daily target is ${draft.dailyCalorieTarget} kcal. ` : 'No calorie target set yet. '}
        <Link href="/nutrition?tab=calculator" className="link">
          Open the nutrition calculator
        </Link>{' '}
        to set or change it.
      </p>
      <div className="grid gap-4 sm:grid-cols-5">
        <Select label="Sex" value={draft.sex ?? ''} onChange={(e) => set({ sex: (e.target.value || undefined) as ProfileDTO['sex'] })} placeholder="Not set" options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }]} />
        <Input label="Age" type="number" min={1} max={120} value={draft.age ?? ''} onChange={(e) => set({ age: numOrUndef(e.target.value) })} error={err('age')} />
        <Input label="Height (cm)" type="number" min={50} max={260} value={draft.heightCm ?? ''} onChange={(e) => set({ heightCm: numOrUndef(e.target.value) })} error={err('heightCm')} />
        <Input label="Weight (kg)" type="number" min={10} max={500} value={draft.weightKg ?? ''} onChange={(e) => set({ weightKg: numOrUndef(e.target.value) })} error={err('weightKg')} />
        <Select label="Activity" value={draft.activityLevel} onChange={(e) => set({ activityLevel: e.target.value as ProfileDTO['activityLevel'] })} options={ACTIVITY_LEVELS.map((a) => ({ value: a.id, label: a.label }))} />
      </div>
    </>
  );
}

function StepReview({ draft }: StepProps) {
  const rows: [string, ReactNode][] = [
    ['Diet', draft.dietType === 'none' ? 'No restriction' : DIET_META[draft.dietType].label],
    ['Allergens', draft.allergens.length ? draft.allergens.map((a) => `${ALLERGEN_META[a].icon} ${ALLERGEN_META[a].label}`).join(', ') : 'None'],
    ['Intolerances', draft.intolerances.length ? draft.intolerances.map(intoleranceLabel).join(', ') : 'None'],
    ['Dislikes', draft.dislikedIngredients.length ? draft.dislikedIngredients.join(', ') : 'None'],
    ['Cuisines', draft.cuisinePreferences.length ? draft.cuisinePreferences.join(', ') : 'Any'],
    ['Goal', HEALTH_GOALS.find((g) => g.id === draft.healthGoal)?.label ?? draft.healthGoal],
    ['Household', `${draft.householdSize} ${draft.householdSize === 1 ? 'person' : 'people'}`],
    ['Weekly budget', draft.weeklyBudget != null ? formatCurrency(draft.weeklyBudget) : 'Not set'],
  ];
  return (
    <>
      <Heading title="Review your profile" hint="Save to apply it everywhere: badges on recipe cards, safety scores, the Safe for me browser and your recommendations." />
      <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="border-b border-savora-beige-200 pb-2">
            <dt className="text-xs uppercase tracking-wide text-savora-brown-400">{k}</dt>
            <dd className="mt-0.5 text-savora-brown-800">{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const ARRAY_KEYS = ['allergens', 'intolerances', 'dislikedIngredients', 'cuisinePreferences'] as const;

/** "Describe yourself" box: the suggestion is merged into the draft (lists are unioned) and reviewed before saving. */
function QuickFill({ draft, apply }: { draft: ProfileDTO; apply: (p: Partial<ProfileDTO>) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ engine: 'ai' | 'rules'; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await suggestProfile(text);
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r.suggestion)) {
        if (v === null || v === undefined) continue;
        if ((ARRAY_KEYS as readonly string[]).includes(k)) next[k] = Array.from(new Set([...(draft[k as (typeof ARRAY_KEYS)[number]] as string[]), ...(v as string[])]));
        else next[k] = v;
      }
      const n = Object.keys(next).length;
      if (n > 0) apply(next as Partial<ProfileDTO>);
      const unavailable = r.meta.aiSkippedBecause === 'ai_unavailable' ? ' AI is unavailable right now, so the simple rule-based reader was used.' : r.meta.aiSkippedBecause === 'ai_not_configured' ? ' AI is not configured on this server, so the simple rule-based reader was used.' : '';
      setNote({ engine: r.meta.engine, text: n > 0 ? `Filled ${n} ${n === 1 ? 'field' : 'fields'}. Review each step, then save.${unavailable}` : `Could not find anything to fill in. Try naming your diet, allergies or dislikes.${unavailable}` });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not read that. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-4 rounded-2xl border border-dashed border-savora-green-300 bg-savora-green-50/60 p-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left text-sm font-medium text-savora-green-800">
        <Sparkles className="h-4 w-4" aria-hidden /> Quick fill: describe yourself in a sentence
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 600))} rows={3} aria-label="Describe your diet" placeholder="I'm vegetarian, lactose intolerant, allergic to cashews, hate bitter gourd, cooking for a family of 4 on Rs 3000 a week." />
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" onClick={run} loading={busy} disabled={text.trim().length < 10}>
              Fill my profile
            </Button>
            {note && (
              <span className="flex items-center gap-2 text-sm text-savora-brown-600" role="status">
                <EngineBadge engine={note.engine} /> {note.text}
              </span>
            )}
            {error && (
              <span className="text-sm text-red-600" role="alert">
                {error}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Six-step dietary profile wizard. Sends only the fields you changed (dotted `$set` on the server). */
export default function ProfileWizard({ onSaved }: { onSaved?: () => void }) {
  const { profile: saved, loading, error, reload, save } = useProfile();
  const toast = useToast();
  const [draft, setDraft] = useState<ProfileDTO | null>(null);
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  /** keys the user actually edited: only these are ever sent, so another writer's changes (F4's calorie target) are never overwritten */
  const [touched, setTouched] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (saved && !draft) setDraft(saved);
  }, [saved, draft]);

  const patch: ProfilePatch = useMemo(() => {
    if (!saved || !draft) return {};
    const changed = diffProfile(saved, draft) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(changed).filter(([k]) => touched.has(k))) as ProfilePatch;
  }, [saved, draft, touched]);
  const dirty = Object.keys(patch).length > 0;

  // warn before leaving the page with unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  if (error && !saved) {
    return (
      <Card>
        <EmptyState title="Could not load your profile" description={error.message} action={<Button onClick={() => reload()} leftIcon={<RefreshCw className="h-4 w-4" aria-hidden />}>Try again</Button>} />
      </Card>
    );
  }
  if (loading || !draft || !saved) {
    return (
      <Card className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </Card>
    );
  }

  const set = (p: Partial<ProfileDTO>) => {
    setErrors({});
    setTouched((cur) => new Set([...cur, ...Object.keys(p)]));
    setDraft({ ...draft, ...p });
  };

  const onSave = async () => {
    setSaving(true);
    setErrors({});
    try {
      const next = await save(patch);
      setDraft(next);
      setTouched(new Set());
      toast.success('Profile saved', 'Your recipes, plans and suggestions now use it.');
      onSaved?.();
    } catch (err) {
      if (err instanceof ApiClientError && err.errors) setErrors(err.errors);
      toast.error('Could not save your profile', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const props: StepProps = { draft, set, errors };
  const last = step === STEPS.length - 1;

  return (
    <div className="pb-24">
      <nav aria-label="Profile steps" className="mb-6 flex gap-1 overflow-x-auto scrollbar-hide">
        {STEPS.map((label, i) => (
          <button
            key={label}
            type="button"
            onClick={() => setStep(i)}
            aria-current={i === step ? 'step' : undefined}
            className={cn('flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm transition-colors', i === step ? 'bg-savora-green-500 text-white' : i < step ? 'bg-savora-green-50 text-savora-green-700' : 'bg-savora-beige-100 text-savora-brown-500 hover:bg-savora-beige-200')}
          >
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold', i === step ? 'bg-white/25' : 'bg-white/70')}>{i < step ? <Check className="h-3 w-3" aria-hidden /> : i + 1}</span>
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}
      </nav>

      <QuickFill draft={draft} apply={set} />
      <Card>
        <AnimatePresence mode="wait">
          <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
            {step === 0 && <StepDiet {...props} />}
            {step === 1 && <StepAllergens {...props} />}
            {step === 2 && <StepIntolerances {...props} />}
            {step === 3 && <StepCuisine {...props} />}
            {step === 4 && <StepGoals {...props} />}
            {step === 5 && <StepReview {...props} />}
          </motion.div>
        </AnimatePresence>

        {Object.keys(errors).length > 0 && (
          <p className="mt-4 text-sm text-red-600" role="alert">
            {Object.entries(errors).map(([k, v]) => `${k}: ${v[0]}`).join(' · ')}
          </p>
        )}

        <div className="mt-8 flex items-center justify-between gap-3">
          <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0} leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden />}>
            Back
          </Button>
          {last ? (
            <Button onClick={onSave} loading={saving} disabled={!dirty} leftIcon={<Save className="h-4 w-4" aria-hidden />}>
              {isPristine(saved) && !dirty ? 'Nothing to save' : 'Save profile'}
            </Button>
          ) : (
            <Button onClick={() => setStep((s) => s + 1)} rightIcon={<ArrowRight className="h-4 w-4" aria-hidden />}>
              Next
            </Button>
          )}
        </div>
      </Card>
      <Disclaimer className="mt-4" />

      <AnimatePresence>
        {dirty && (
          <motion.div initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} className="fixed inset-x-0 bottom-0 z-40 border-t border-savora-beige-300 bg-white/95 px-4 py-3 shadow-soft-lg backdrop-blur" role="region" aria-label="Unsaved changes">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
              <p className="text-sm text-savora-brown-600">
                {Object.keys(patch).length} unsaved {Object.keys(patch).length === 1 ? 'change' : 'changes'}
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => {
                    setDraft(saved);
                    setTouched(new Set());
                  }} leftIcon={<Undo2 className="h-4 w-4" aria-hidden />}>
                  Discard
                </Button>
                <Button size="sm" onClick={onSave} loading={saving} leftIcon={<Save className="h-4 w-4" aria-hidden />}>
                  Save profile
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
