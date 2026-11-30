'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, ArrowLeft, Bell, ChefHat, Clock, Minus, Play, Plus, RotateCcw, Timer, Users } from 'lucide-react';
import { useMemo } from 'react';
import { Badge, Button } from '@/components/ui';
import { checkDiet, detectAllergens, type DietId, DIET_IDS } from '@/lib/food';
import { cn } from '@/lib/utils';
import type { CookAction, CookState } from '../lib/cookReducer';
import type { StepIngredientMap } from '../lib/stepIngredients';
import { extractTimers } from '../lib/timerExtractor';
import type { VoiceMode, CookPrefs } from '../hooks/useCookPrefs';
import type { AssistantProfile, CookRecipe } from '../types';
import IngredientChecklist from './IngredientChecklist';

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-savora-beige-200 bg-white px-4 py-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 accent-savora-green-500" />
      <span>
        <span className="block font-medium text-savora-brown-700">{label}</span>
        {hint && <span className="block text-sm text-savora-brown-400">{hint}</span>}
      </span>
    </label>
  );
}

/** Pre-flight screen: safety heads-up, servings, mise-en-place checklist, options, then "Start cooking". */
export default function CookPrep({
  recipe,
  state,
  dispatch,
  links,
  profile,
  prefs,
  setPrefs,
  voiceAvailable,
  notifPermission,
  onEnableNotifications,
  resumable,
  onResume,
  onStartOver,
  onStart,
  onExit,
}: {
  recipe: CookRecipe;
  state: CookState;
  dispatch: (a: CookAction) => void;
  links: StepIngredientMap;
  profile: AssistantProfile | null;
  prefs: CookPrefs;
  setPrefs: (p: Partial<CookPrefs>) => void;
  voiceAvailable: boolean;
  notifPermission: NotificationPermission | 'unsupported';
  onEnableNotifications: () => void;
  resumable: CookState | null;
  onResume: () => void;
  onStartOver: () => void;
  onStart: () => void;
  onExit: () => void;
}) {
  const factor = state.servings / recipe.servings;
  const timerCount = useMemo(() => recipe.steps.reduce((n, s) => n + extractTimers(s.text).length, 0), [recipe.steps]);

  // safety heads-up: allergens, diet and dislikes against the logged-in user's profile
  const warnings = useMemo(() => {
    const out: string[] = [];
    if (!profile) return out;
    const names = recipe.ingredients.map((i) => i.name);
    const mine = (profile.allergens ?? []).map((a) => a.toLowerCase());
    let present = new Set(recipe.allergens.map((a) => a.toLowerCase()));
    try {
      detectAllergens(names).allergens.forEach((a) => present.add(a.toLowerCase()));
    } catch {
      present = new Set(present);
    }
    const hit = mine.filter((a) => present.has(a));
    if (hit.length) out.push(`Contains ${hit.join(', ')}: on your allergy list.`);
    const diet = profile.dietType;
    if (diet && diet !== 'none' && (DIET_IDS as readonly string[]).includes(diet)) {
      try {
        const res = checkDiet(names, diet as DietId);
        if (!res.compliant) out.push(`Not ${diet.replace('_', ' ')}: ${res.violations.slice(0, 3).map((v) => v.ingredient).join(', ')}.`);
      } catch {
        /* ignore */
      }
    }
    if ((profile.intolerances ?? []).some((i) => /lactose|dairy/i.test(i)) && present.has('milk')) out.push('Contains dairy: you listed a lactose intolerance.');
    const dislikes = (profile.dislikedIngredients ?? []).filter((d) => d && names.some((n) => n.toLowerCase().includes(d.toLowerCase())));
    if (dislikes.length) out.push(`Includes something you dislike: ${dislikes.join(', ')}.`);
    return out;
  }, [profile, recipe]);

  const voiceOptions: { id: VoiceMode; label: string }[] = [
    { id: 'off', label: 'Off' },
    { id: 'push', label: 'Push to talk' },
    { id: 'handsfree', label: 'Hands-free' },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-32 pt-6 sm:px-6">
      <div className="mb-6 flex items-center justify-between">
        <button type="button" onClick={onExit} className="inline-flex items-center gap-2 text-savora-brown-500 hover:text-savora-green-600">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to recipe
        </button>
        <Badge variant="green" size="md"><ChefHat className="h-4 w-4" aria-hidden /> Cook mode</Badge>
      </div>

      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        <h1 className="font-serif text-3xl font-bold text-savora-brown-800 sm:text-4xl">{recipe.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-savora-brown-500">
          <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden /> {recipe.prepTime + recipe.cookTime || '-'} min</span>
          <span className="inline-flex items-center gap-1.5"><ChefHat className="h-4 w-4" aria-hidden /> {recipe.steps.length} steps</span>
          <span className="inline-flex items-center gap-1.5"><Timer className="h-4 w-4" aria-hidden /> {timerCount} timer{timerCount === 1 ? '' : 's'} found</span>
        </div>

        {resumable && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-savora-green-200 bg-savora-green-50 p-4">
            <p className="text-savora-green-800">
              You have a cooking session in progress{resumable.phase === 'cooking' ? ` (step ${resumable.stepIndex + 1} of ${recipe.steps.length})` : ''}.
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={onResume} leftIcon={<Play className="h-4 w-4" />}>Resume</Button>
              <Button size="sm" variant="outline" onClick={onStartOver} leftIcon={<RotateCcw className="h-4 w-4" />}>Start over</Button>
            </div>
          </div>
        )}

        {warnings.length > 0 && (
          <div role="alert" className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900" data-testid="cook-warnings">
            <p className="mb-1 flex items-center gap-2 font-semibold"><AlertTriangle className="h-5 w-5" aria-hidden /> Heads-up for your profile</p>
            <ul className="list-disc space-y-0.5 pl-6 text-sm">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between rounded-2xl bg-white p-4 shadow-soft">
          <div>
            <p className="flex items-center gap-2 font-medium text-savora-brown-700"><Users className="h-5 w-5" aria-hidden /> Servings</p>
            <p className="text-sm text-savora-brown-400">
              This recipe makes {recipe.servings}{factor !== 1 ? ` (scaled x${Math.round(factor * 100) / 100})` : ''}. Amounts in the step text stay as written.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => dispatch({ type: 'SET_SERVINGS', servings: state.servings - 1 })} disabled={state.servings <= 1} aria-label="Fewer servings" className="rounded-full bg-savora-beige-100 p-2.5 text-savora-brown-600 hover:bg-savora-beige-200 disabled:opacity-40">
              <Minus className="h-5 w-5" aria-hidden />
            </button>
            <span className="w-10 text-center font-serif text-2xl font-semibold tabular-nums" aria-live="polite">{state.servings}</span>
            <button type="button" onClick={() => dispatch({ type: 'SET_SERVINGS', servings: state.servings + 1 })} aria-label="More servings" className="rounded-full bg-savora-beige-100 p-2.5 text-savora-brown-600 hover:bg-savora-beige-200">
              <Plus className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>

        <div className="mt-6">
          {recipe.ingredients.length === 0 ? (
            <p className="rounded-2xl bg-white p-4 text-savora-brown-500 shadow-soft">This recipe has no ingredient list.</p>
          ) : (
            <IngredientChecklist
              recipe={recipe}
              factor={factor}
              checked={state.checked}
              onToggle={(key) => dispatch({ type: 'TOGGLE_CHECK', key })}
              onCheckAll={(keys) => dispatch({ type: 'CHECK_ALL', keys })}
              links={links}
              profile={profile}
            />
          )}
        </div>

        <div className="mt-6 space-y-2">
          <h3 className="font-serif text-lg font-semibold text-savora-brown-800">Options</h3>
          <Toggle checked={prefs.wakeLock} onChange={(v) => setPrefs({ wakeLock: v })} label="Keep the screen on" hint="Uses the Screen Wake Lock API where your browser supports it." />
          <Toggle checked={prefs.readAloud} onChange={(v) => setPrefs({ readAloud: v })} label="Read each step aloud" hint="Uses your device voice. Say or tap 'repeat' to hear a step again." />
          <div className="rounded-xl border border-savora-beige-200 bg-white px-4 py-3">
            <p className="font-medium text-savora-brown-700">Voice control</p>
            <p className="mb-2 text-sm text-savora-brown-400">
              {voiceAvailable ? 'Say "next", "back", "repeat", "start timer" or "how much salt?".' : 'Not available in this browser (try Chrome, Edge or Safari, or log in for the recording fallback).'}
            </p>
            <div className="inline-flex rounded-xl bg-savora-beige-100 p-1" role="radiogroup" aria-label="Voice control mode">
              {voiceOptions.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={prefs.voice === o.id}
                  disabled={!voiceAvailable && o.id !== 'off'}
                  onClick={() => setPrefs({ voice: o.id })}
                  className={cn('rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40', prefs.voice === o.id ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500')}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-savora-beige-200 bg-white px-4 py-3">
            <div>
              <p className="flex items-center gap-2 font-medium text-savora-brown-700"><Bell className="h-4 w-4" aria-hidden /> Timer alerts</p>
              <p className="text-sm text-savora-brown-400">A sound always plays. Notifications help when the tab is in the background.</p>
            </div>
            {notifPermission === 'unsupported' ? (
              <span className="text-sm text-savora-brown-400">Not supported</span>
            ) : notifPermission === 'granted' ? (
              <Badge variant="green">Notifications on</Badge>
            ) : notifPermission === 'denied' ? (
              <span className="text-sm text-savora-brown-400">Blocked in browser settings</span>
            ) : (
              <Button size="sm" variant="outline" onClick={onEnableNotifications}>Enable notifications</Button>
            )}
          </div>
        </div>
      </motion.div>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-savora-beige-200 bg-savora-cream/95 p-4 backdrop-blur">
        <div className="mx-auto max-w-3xl">
          <Button size="lg" className="w-full" onClick={onStart} leftIcon={<Play className="h-5 w-5" />} disabled={recipe.steps.length === 0}>
            Start cooking
          </Button>
        </div>
      </div>
    </div>
  );
}
