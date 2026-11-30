'use client';

import { AnimatePresence, motion, type PanInfo } from 'framer-motion';
import { ChevronLeft, ChevronRight, ListChecks, MessageCircle, Minus, Plus, Sun, SunDim, Volume2, VolumeX, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useAssistantChat } from '../hooks/useAssistantChat';
import type { CookPrefs, VoiceMode } from '../hooks/useCookPrefs';
import { useCookVoice } from '../hooks/useCookVoice';
import { useSpeechSynthesis } from '../hooks/useSpeechSynthesis';
import { useWakeLock } from '../hooks/useWakeLock';
import { estimateRemainingSec, type CookAction, type CookState } from '../lib/cookReducer';
import type { ParsedIntent } from '../lib/intentParser';
import { buildQuickPrompts } from '../lib/quickPrompts';
import { scaleQuantityText } from '../lib/quantity';
import { answerWithRules, isLocalFastPath } from '../lib/rulesEngine';
import type { StepIngredientMap } from '../lib/stepIngredients';
import { formatDuration } from '../lib/timerExtractor';
import type { AssistantProfile, CookRecipe, Engine, RuleAnswer, TimerSpec } from '../types';
import ChatPanel from './ChatPanel';
import IngredientChecklist from './IngredientChecklist';
import SafeText from './SafeText';
import StepView from './StepView';
import TimerDock from './TimerDock';
import VoiceButton from './VoiceButton';

type DrawerKind = 'none' | 'ingredients' | 'chat';

function Drawer({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div key="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 z-20 bg-black/30" aria-hidden />
          <motion.aside
            key="panel"
            role="dialog"
            aria-label={title}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="fixed inset-x-0 bottom-0 z-30 flex max-h-[85vh] flex-col rounded-t-3xl bg-savora-cream shadow-soft-lg md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-3xl"
          >
            <div className="flex items-center justify-between border-b border-savora-beige-200 px-4 py-3">
              <h2 className="font-serif text-lg font-semibold text-savora-brown-800">{title}</h2>
              <button type="button" onClick={onClose} aria-label={`Close ${title}`} className="rounded-lg p-2 text-savora-brown-500 hover:bg-savora-beige-100">
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

interface Reply {
  text: string;
  engine?: Engine;
  pending?: boolean;
}

/** The cooking screen: big step, progress, timers, voice, read-aloud, wake lock, drawers for ingredients and chat, keyboard and swipe navigation. */
export default function CookStepper({
  recipe,
  state,
  dispatch,
  now,
  links,
  specs,
  profile,
  prefs,
  setPrefs,
  authed,
  unlockAudio,
  onExit,
}: {
  recipe: CookRecipe;
  state: CookState;
  dispatch: (a: CookAction) => void;
  now: number;
  links: StepIngredientMap;
  specs: TimerSpec[][];
  profile: AssistantProfile | null;
  prefs: CookPrefs;
  setPrefs: (p: Partial<CookPrefs>) => void;
  authed: boolean;
  unlockAudio: () => void;
  onExit: () => void;
}) {
  const stepCount = recipe.steps.length;
  const factor = state.servings / recipe.servings;
  const [drawer, setDrawer] = useState<DrawerKind>('none');
  const [reply, setReply] = useState<Reply | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const synth = useSpeechSynthesis();
  const wake = useWakeLock(prefs.wakeLock);
  const chat = useAssistantChat({
    surface: 'cook',
    recipeId: recipe.id,
    enabled: authed,
    getContext: () => ({ stepIndex: stateRef.current.stepIndex, servings: stateRef.current.servings }),
  });

  // ---- actions -----------------------------------------------------------------------------------
  const goNext = useCallback(() => dispatch({ type: 'NEXT', stepCount }), [dispatch, stepCount]);
  const goBack = useCallback(() => dispatch({ type: 'BACK' }), [dispatch]);

  const stepSpeech = useCallback(
    (i: number) => {
      const step = recipe.steps[i];
      if (!step) return '';
      const timers = specs[i] ?? [];
      const extra = timers.length ? ` This step has a ${formatDuration(timers[0].lowSec)} timer. Say start timer.` : '';
      return `Step ${i + 1} of ${stepCount}. ${step.text}${extra}`;
    },
    [recipe.steps, specs, stepCount]
  );
  const readStep = useCallback(() => synth.speak(stepSpeech(stateRef.current.stepIndex)), [synth, stepSpeech]);

  // read each step aloud when the step changes (only while cooking and when enabled)
  const lastRead = useRef<number | null>(null);
  useEffect(() => {
    if (!prefs.readAloud || state.phase !== 'cooking') return;
    if (lastRead.current === state.stepIndex) return;
    lastRead.current = state.stepIndex;
    synth.speak(stepSpeech(state.stepIndex));
  }, [prefs.readAloud, state.stepIndex, state.phase, synth, stepSpeech]);
  useEffect(() => {
    if (!prefs.readAloud) {
      lastRead.current = null;
      synth.cancel();
    }
  }, [prefs.readAloud, synth]);

  const addTimer = useCallback(
    (seconds: number, label: string, extra: { sidesLeft?: number } = {}) => {
      unlockAudio();
      dispatch({
        type: 'ADD_TIMER',
        timer: { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, label, stepIndex: stateRef.current.stepIndex, totalSec: seconds, ...extra },
        now: Date.now(),
      });
    },
    [dispatch, unlockAudio]
  );
  const startSpecTimer = useCallback((s: TimerSpec) => addTimer(s.lowSec, s.label, s.perSide ? { sidesLeft: 1 } : {}), [addTimer]);

  const showReply = useCallback(
    (text: string, engine?: Engine, speak = false) => {
      setReply({ text, engine });
      if (speak) synth.speak(text);
    },
    [synth]
  );

  const localAnswer = useCallback(
    (q: string): RuleAnswer => answerWithRules(q, { recipe, stepIndex: stateRef.current.stepIndex, factor: stateRef.current.servings / recipe.servings, profile }),
    [recipe, profile]
  );

  const ask = useCallback(
    async (text: string, speak: boolean) => {
      if (isLocalFastPath(text) || !authed) {
        const a = localAnswer(text);
        showReply(authed ? a.text : `${a.text}${a.intent === 'help' ? '\n\nLog in to ask the AI sous-chef anything.' : ''}`, 'rules', speak);
        return;
      }
      setReply({ text: '', pending: true });
      const answer = await chat.send(text);
      if (answer) {
        setReply({ text: answer });
        if (speak) synth.speak(answer);
      } else setReply({ text: 'I could not get an answer. Open the chat to retry.' });
    },
    [authed, chat, localAnswer, showReply, synth]
  );

  const handleIntent = useCallback(
    (p: ParsedIntent) => {
      const it = p.intent;
      const spoken = prefs.voice !== 'off';
      const s = stateRef.current;
      switch (it.type) {
        case 'next': return goNext();
        case 'back': return goBack();
        case 'repeat': return readStep();
        case 'goto': return dispatch({ type: 'GOTO', index: it.n - 1, stepCount });
        case 'start_timer': {
          if (it.seconds) return addTimer(it.seconds, 'Timer');
          const first = specs[s.stepIndex]?.[0];
          if (first) return startSpecTimer(first);
          return showReply('There is no timer in this step. Say "set a timer for 5 minutes".', undefined, spoken);
        }
        case 'add_time': {
          const target = [...s.timers].reverse().find((t) => t.status === 'ringing') ?? [...s.timers].reverse().find((t) => t.status !== 'dismissed');
          if (target) return dispatch({ type: 'ADD_TIME', id: target.id, seconds: it.seconds, now: Date.now() });
          return showReply('There is no timer running.', undefined, spoken);
        }
        case 'stop_timers':
          s.timers.filter((t) => t.status === 'ringing').forEach((t) => dispatch({ type: 'DISMISS_TIMER', id: t.id }));
          return synth.cancel();
        case 'pause_timers': return dispatch({ type: 'PAUSE_ALL', now: Date.now() });
        case 'resume_timers': return dispatch({ type: 'RESUME_ALL', now: Date.now() });
        case 'read_ingredients': {
          const idx = links.byStep[s.stepIndex]?.length ? links.byStep[s.stepIndex] : recipe.ingredients.map((_, i) => i);
          const list = idx.map((i) => `${scaleQuantityText(recipe.ingredients[i].quantity, s.servings / recipe.servings).text} ${recipe.ingredients[i].name}`);
          setReply({ text: list.map((l) => `- ${l}`).join('\n') });
          return synth.speak(list.join(', '));
        }
        case 'how_much': {
          const a = localAnswer(`how much ${it.query}`);
          return showReply(a.text, 'rules', true);
        }
        case 'servings':
          return dispatch({ type: 'SET_SERVINGS', servings: it.n });
        case 'stop_speaking':
          s.timers.filter((t) => t.status === 'ringing').forEach((t) => dispatch({ type: 'DISMISS_TIMER', id: t.id }));
          return synth.cancel();
        case 'mute': return setPrefs({ readAloud: false });
        case 'unmute': return setPrefs({ readAloud: true });
        case 'ask': return void ask(it.text, spoken);
        default:
      }
    },
    [addTimer, ask, dispatch, goBack, goNext, links.byStep, localAnswer, prefs.voice, readStep, recipe.ingredients, recipe.servings, setPrefs, showReply, specs, startSpecTimer, stepCount, synth]
  );

  const voice = useCookVoice({ mode: prefs.voice, speaking: synth.speaking, authed, active: state.phase === 'cooking', onIntent: handleIntent });

  const onMicToggle = () => {
    unlockAudio();
    if (prefs.voice === 'off') setPrefs({ voice: 'push' });
    voice.toggle();
  };

  // ---- keyboard ------------------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case 'ArrowRight': e.preventDefault(); goNext(); break;
        case 'ArrowLeft': e.preventDefault(); goBack(); break;
        case 't': case 'T': { const first = specs[stateRef.current.stepIndex]?.[0]; if (first) startSpecTimer(first); break; }
        case 'r': case 'R': readStep(); break;
        case 'm': case 'M': onMicToggle(); break;
        case 'i': case 'I': setDrawer((d) => (d === 'ingredients' ? 'none' : 'ingredients')); break;
        case 'c': case 'C': setDrawer((d) => (d === 'chat' ? 'none' : 'chat')); break;
        case 'Escape': setDrawer('none'); break;
        case '+': case '=': setPrefs({ textScale: Math.min(2, prefs.textScale + 1) as 0 | 1 | 2 }); break;
        case '-': setPrefs({ textScale: Math.max(0, prefs.textScale - 1) as 0 | 1 | 2 }); break;
        default:
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers are refreshed through refs; the listener is cheap to rebind
  }, [goNext, goBack, readStep, specs, startSpecTimer, prefs.textScale, setPrefs, voice.toggle, prefs.voice]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x < -80 || info.velocity.x < -500) goNext();
    else if (info.offset.x > 80 || info.velocity.x > 500) goBack();
  };

  const totalMinutes = recipe.prepTime + recipe.cookTime;
  const etaMin = Math.max(0, Math.round(estimateRemainingSec(recipe.steps, state.stepIndex, totalMinutes, state.timers, now) / 60));
  const quickPrompts = useMemo(() => buildQuickPrompts(recipe, state.stepIndex), [recipe, state.stepIndex]);
  const isLast = state.stepIndex >= stepCount - 1;

  return (
    <div className="flex h-full flex-col">
      <a href="#cook-step" className="sr-only focus:not-sr-only">Skip to the current step</a>
      <header className="border-b border-savora-beige-200 bg-savora-beige-50/90 px-3 py-2 backdrop-blur sm:px-5">
        <div className="flex items-center gap-1 sm:gap-2">
          <button type="button" onClick={onExit} aria-label="Exit cook mode" className="rounded-xl p-2.5 text-savora-brown-600 hover:bg-savora-beige-100">
            <X className="h-5 w-5" aria-hidden />
          </button>
          <h1 className="min-w-0 flex-1 truncate font-serif text-lg font-semibold text-savora-brown-800">{recipe.title}</h1>
          <span
            title={wake.supported ? (wake.active ? 'The screen will stay on' : 'Screen lock is off') : 'Your browser may dim the screen'}
            className={cn('hidden items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex', wake.active ? 'bg-savora-green-100 text-savora-green-700' : 'bg-savora-beige-100 text-savora-brown-400')}
          >
            {wake.active ? <Sun className="h-3.5 w-3.5" aria-hidden /> : <SunDim className="h-3.5 w-3.5" aria-hidden />}
            {wake.active ? 'Screen on' : wake.supported ? 'Screen may dim' : 'No wake lock'}
          </span>
          <button type="button" onClick={() => setPrefs({ textScale: Math.max(0, prefs.textScale - 1) as 0 | 1 | 2 })} aria-label="Smaller text" className="rounded-xl p-2.5 text-savora-brown-600 hover:bg-savora-beige-100">
            <Minus className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={() => setPrefs({ textScale: Math.min(2, prefs.textScale + 1) as 0 | 1 | 2 })} aria-label="Larger text" className="rounded-xl p-2.5 text-savora-brown-600 hover:bg-savora-beige-100">
            <Plus className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setPrefs({ readAloud: !prefs.readAloud })}
            aria-pressed={prefs.readAloud}
            aria-label={prefs.readAloud ? 'Turn read-aloud off' : 'Turn read-aloud on'}
            disabled={!synth.supported}
            className={cn('rounded-xl p-2.5 hover:bg-savora-beige-100 disabled:opacity-40', prefs.readAloud ? 'text-savora-green-600' : 'text-savora-brown-500')}
          >
            {prefs.readAloud ? <Volume2 className="h-5 w-5" aria-hidden /> : <VolumeX className="h-5 w-5" aria-hidden />}
          </button>
          <VoiceButton
            provider={voice.provider}
            mode={prefs.voice}
            listening={voice.listening}
            busy={voice.busy}
            level={voice.level}
            onToggle={onMicToggle}
            onMode={(m: VoiceMode) => {
              unlockAudio();
              setPrefs({ voice: m });
            }}
          />
          <button type="button" onClick={() => setDrawer((d) => (d === 'ingredients' ? 'none' : 'ingredients'))} aria-label="Ingredients" title="Ingredients (I)" className="rounded-xl p-2.5 text-savora-brown-600 hover:bg-savora-beige-100">
            <ListChecks className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" onClick={() => setDrawer((d) => (d === 'chat' ? 'none' : 'chat'))} aria-label="Ask the assistant" title="Ask (C)" className="rounded-xl p-2.5 text-savora-brown-600 hover:bg-savora-beige-100">
            <MessageCircle className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-3">
          <div className="flex flex-1 gap-1" role="progressbar" aria-valuemin={1} aria-valuemax={stepCount} aria-valuenow={state.stepIndex + 1} aria-label="Recipe progress">
            {recipe.steps.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => dispatch({ type: 'GOTO', index: i, stepCount })}
                aria-label={`Go to step ${i + 1}`}
                className={cn('h-2.5 flex-1 rounded-full transition-colors', i < state.stepIndex ? 'bg-savora-green-500' : i === state.stepIndex ? 'bg-savora-green-300' : 'bg-savora-beige-300')}
              />
            ))}
          </div>
          <span className="shrink-0 text-xs font-medium text-savora-brown-500">{etaMin > 0 ? `about ${etaMin} min left` : 'almost done'}</span>
        </div>
      </header>

      <div className="sr-only" aria-live="polite">Step {state.stepIndex + 1} of {stepCount}</div>

      <main id="cook-step" className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-10">
        <motion.div drag="x" dragDirectionLock dragConstraints={{ left: 0, right: 0 }} dragElastic={0.18} onDragEnd={onDragEnd} style={{ touchAction: 'pan-y' }}>
          <StepView
            recipe={recipe}
            stepIndex={state.stepIndex}
            factor={factor}
            stepIngredients={links.byStep[state.stepIndex] ?? []}
            specs={specs[state.stepIndex] ?? []}
            timers={state.timers}
            textScale={prefs.textScale}
            onStartTimer={startSpecTimer}
          />
        </motion.div>
      </main>

      <div className="space-y-2 px-3 pb-2 sm:px-6">
        {(voice.interim || voice.heard || voice.note) && (
          <p className="truncate text-sm text-savora-brown-500" aria-live="polite" data-testid="voice-status">
            {voice.listening && voice.interim ? `Hearing: "${voice.interim}"` : voice.note ?? (voice.heard ? `Heard: "${voice.heard}"` : '')}
          </p>
        )}
        {reply && (
          <div className="relative rounded-2xl border border-savora-beige-200 bg-white p-4 pr-10 shadow-soft" data-testid="cook-reply">
            <button type="button" onClick={() => setReply(null)} aria-label="Dismiss answer" className="absolute right-2 top-2 rounded p-1 text-savora-brown-400 hover:bg-savora-beige-100">
              <X className="h-4 w-4" aria-hidden />
            </button>
            {reply.pending ? <p className="text-savora-brown-400">Thinking...</p> : <SafeText text={reply.text} className="text-savora-brown-700" />}
            {reply.engine === 'rules' && !reply.pending && <p className="mt-1 text-xs text-savora-brown-400">Smart rules answer from this recipe</p>}
          </div>
        )}
        <TimerDock timers={state.timers} now={now} dispatch={dispatch} stepIndex={state.stepIndex} onUnlockAudio={unlockAudio} />
      </div>

      <nav className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-savora-beige-200 bg-savora-beige-50/90 p-3 sm:p-4" aria-label="Step navigation">
        <button
          type="button"
          onClick={goBack}
          disabled={state.stepIndex === 0}
          className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-savora-beige-200 px-4 text-lg font-semibold text-savora-brown-700 transition-colors hover:bg-savora-beige-300 disabled:opacity-40"
        >
          <ChevronLeft className="h-6 w-6" aria-hidden /> Back
        </button>
        <button type="button" onClick={readStep} disabled={!synth.supported} className="hidden min-h-[56px] items-center gap-2 rounded-2xl px-4 text-savora-brown-600 hover:bg-savora-beige-100 disabled:opacity-40 sm:flex" title="Read aloud (R)">
          <Volume2 className="h-5 w-5" aria-hidden /> Read aloud
        </button>
        <button
          type="button"
          onClick={goNext}
          className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-savora-green-500 px-4 text-lg font-semibold text-white transition-colors hover:bg-savora-green-600 sm:col-start-3"
        >
          {isLast ? 'Finish' : 'Next step'} <ChevronRight className="h-6 w-6" aria-hidden />
        </button>
      </nav>

      <Drawer open={drawer === 'ingredients'} title="Ingredients" onClose={() => setDrawer('none')}>
        <div className="p-4">
          <IngredientChecklist
            recipe={recipe}
            factor={factor}
            checked={state.checked}
            onToggle={(key) => dispatch({ type: 'TOGGLE_CHECK', key })}
            links={links}
            profile={profile}
            highlight={links.byStep[state.stepIndex]}
          />
        </div>
      </Drawer>
      <Drawer open={drawer === 'chat'} title="Ask the assistant" onClose={() => setDrawer('none')}>
        <ChatPanel
          chat={chat}
          prompts={quickPrompts}
          guestAnswer={(q) => localAnswer(q)}
          onReply={(t) => prefs.voice !== 'off' && synth.speak(t)}
          emptyTitle={`Questions about ${recipe.title}?`}
          emptyText="I know this recipe, the step you are on and your allergies."
        />
      </Drawer>
    </div>
  );
}
