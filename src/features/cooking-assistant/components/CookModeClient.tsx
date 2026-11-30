'use client';

import { motion } from 'framer-motion';
import { ChefHat, MessageCircle, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, Spinner, buttonClasses } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { logCookInteraction } from '../client';
import { useAlarm } from '../hooks/useAlarm';
import { useCookPrefs } from '../hooks/useCookPrefs';
import { useCookSession } from '../hooks/useCookSession';
import { useTimerEngine } from '../hooks/useTimerEngine';
import { toAssistantProfile } from '../lib/adapt';
import { openAssistant } from '../lib/assistantBus';
import { linkIngredients } from '../lib/stepIngredients';
import { extractTimers } from '../lib/timerExtractor';
import type { CookRecipe } from '../types';
import CookPrep from './CookPrep';
import CookStepper from './CookStepper';

function DoneScreen({ recipe, onAgain }: { recipe: CookRecipe; onAgain: () => void }) {
  return (
    <div className="flex h-full items-center justify-center px-4">
      <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} className="max-w-md text-center">
        <ChefHat className="mx-auto mb-4 h-16 w-16 text-savora-green-500" aria-hidden />
        <h1 className="font-serif text-4xl font-bold text-savora-brown-800">Enjoy your meal</h1>
        <p className="mt-2 text-lg text-savora-brown-500">{recipe.title} is done. Leftovers? Ask the assistant how to store and reheat them safely.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href={`/recipes/${recipe.id}`} className={buttonClasses('primary', 'md')}>Back to the recipe</Link>
          <button type="button" onClick={onAgain} className={buttonClasses('outline', 'md', 'gap-2')}><RotateCcw className="h-4 w-4" aria-hidden /> Cook again</button>
          <button type="button" onClick={() => openAssistant({ recipeId: recipe.id, recipeTitle: recipe.title, prompt: 'How long do the leftovers keep and how should I reheat them?', send: false })} className={buttonClasses('ghost', 'md', 'gap-2')}>
            <MessageCircle className="h-4 w-4" aria-hidden /> Ask about leftovers
          </button>
        </div>
      </motion.div>
    </div>
  );
}

/** Full-screen cook mode: prep (mise en place) -> cooking -> done. Covers the Navbar/Footer (the page sits inside the (main) layout). */
export default function CookModeClient({ recipe }: { recipe: CookRecipe }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const authed = !!user;
  const profile = useMemo(() => (user ? toAssistantProfile(user.profile) : null), [user]);
  const [prefs, setPrefs] = useCookPrefs();
  const { state, dispatch, resumable, resume, startOver } = useCookSession(recipe);
  const links = useMemo(() => linkIngredients(recipe.ingredients, recipe.steps), [recipe]);
  const specs = useMemo(() => recipe.steps.map((s) => extractTimers(s.text)), [recipe]);
  const now = useTimerEngine(state.timers, dispatch);
  const ringing = useMemo(() => state.timers.filter((t) => t.status === 'ringing'), [state.timers]);
  const alarm = useAlarm(ringing, { enabled: true, recipeTitle: recipe.title });
  const [voiceAvailable, setVoiceAvailable] = useState(false);

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setVoiceAvailable(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition || (authed && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined')));
  }, [authed]);

  // the overlay owns the screen: stop the page behind it from scrolling
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // tell the recommendations feature (HTTP only, fire-and-forget) once per finished session
  const reported = useRef(false);
  useEffect(() => {
    if (state.phase === 'done' && authed && !reported.current) {
      reported.current = true;
      logCookInteraction(recipe.id);
    }
    if (state.phase !== 'done') reported.current = false;
  }, [state.phase, authed, recipe.id]);

  const exit = () => router.push(`/recipes/${recipe.id}`);
  const start = () => {
    alarm.unlock(); // audio and notifications may only be enabled from a user gesture
    dispatch({ type: 'START' });
  };

  let content: React.ReactNode;
  if (recipe.steps.length === 0) {
    content = (
      <div className="flex h-full items-center justify-center">
        <EmptyState
          icon={ChefHat}
          title="This recipe has no steps yet"
          description="Cook mode walks you through the instructions one step at a time, so the recipe needs at least one."
          action={<Link href={`/recipes/${recipe.id}`} className={buttonClasses('primary', 'md')}>Back to the recipe</Link>}
        />
      </div>
    );
  } else if (authLoading) {
    content = <div className="flex h-full items-center justify-center"><Spinner size="lg" label="Loading cook mode" /></div>;
  } else if (state.phase === 'prep') {
    content = (
      <div className="h-full overflow-y-auto">
        <CookPrep
          recipe={recipe}
          state={state}
          dispatch={dispatch}
          links={links}
          profile={profile}
          prefs={prefs}
          setPrefs={setPrefs}
          voiceAvailable={voiceAvailable}
          notifPermission={alarm.permission}
          onEnableNotifications={() => void alarm.requestNotifications()}
          resumable={resumable}
          onResume={() => {
            alarm.unlock(); // a resumed session may have timers still running: unlock audio from this click
            resume();
          }}
          onStartOver={startOver}
          onStart={start}
          onExit={exit}
        />
      </div>
    );
  } else if (state.phase === 'done') {
    content = <DoneScreen recipe={recipe} onAgain={() => dispatch({ type: 'RESET', servings: recipe.servings })} />;
  } else {
    content = (
      <CookStepper
        recipe={recipe}
        state={state}
        dispatch={dispatch}
        now={now}
        links={links}
        specs={specs}
        profile={profile}
        prefs={prefs}
        setPrefs={setPrefs}
        authed={authed}
        unlockAudio={alarm.unlock}
        onExit={exit}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-[60] overflow-hidden bg-savora-cream bg-grid" role="main" aria-label={`Cook mode: ${recipe.title}`} data-testid="cook-mode">
      {content}
    </div>
  );
}
