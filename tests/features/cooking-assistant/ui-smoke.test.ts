/**
 * Server-render smoke tests: render the main screens to static markup (no browser, no jsdom) so hook-order bugs, undefined access and
 * broken props in the initial render surface in CI. Effects do not run in SSR, so interactive behaviour is covered by the pure-logic tests.
 */
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

(globalThis as { React?: unknown }).React = React;

const nav = vi.hoisted(() => ({ path: '/recipes' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement('a', { href, className }, children as never),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
const auth = vi.hoisted(() => ({ user: null as null | { _id: string; profile: Record<string, unknown> } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));

import CookPrep from '@/features/cooking-assistant/components/CookPrep';
import CookModeClient from '@/features/cooking-assistant/components/CookModeClient';
import CookStepper from '@/features/cooking-assistant/components/CookStepper';
import GlobalAssistant from '@/features/cooking-assistant/components/GlobalAssistant';
import RecipeDetailSlot from '@/features/cooking-assistant/components/RecipeDetailSlot';
import TechniqueLookup from '@/features/cooking-assistant/components/TechniqueLookup';
import TimerDock from '@/features/cooking-assistant/components/TimerDock';
import { initialState, type CookState } from '@/features/cooking-assistant/lib/cookReducer';
import { DEFAULT_PREFS } from '@/features/cooking-assistant/hooks/useCookPrefs';
import { linkIngredients } from '@/features/cooking-assistant/lib/stepIngredients';
import { extractTimers } from '@/features/cooking-assistant/lib/timerExtractor';
import type { RecipeDTO } from '@/types/recipe';
import { PANCAKES, RISOTTO } from './fixtures';

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const noop = () => undefined;

describe('cook mode screens', () => {
  it('renders the prep screen with checklist, options and safety heads-up for a logged-in user', () => {
    auth.user = { _id: 'u1', profile: { allergens: ['milk'], dietType: 'vegan', intolerances: [], dislikedIngredients: ['mushroom'], cookingSkill: 'beginner', householdSize: 2 } };
    const html = renderToStaticMarkup(createElement(CookModeClient, { recipe: RISOTTO }));
    const t = text(html);
    expect(html).toContain('data-testid="cook-mode"');
    expect(t).toContain('Mushroom Risotto');
    expect(t).toContain('Mise en place');
    expect(t).toContain('Start cooking');
    expect(t).toContain('1 timer found');
    expect(t).toContain('Heads-up for your profile');
    expect(t).toMatch(/Contains .*milk/);
    expect(t).toContain('Includes something you dislike: mushroom');
    expect(t).toContain('Keep the screen on');
    expect(t).toContain('Voice control');
    expect(t).toContain('300g Arborio rice');
  });

  it('shows no heads-up for guests and scales servings in the checklist', () => {
    auth.user = null;
    const links = linkIngredients(PANCAKES.ingredients, PANCAKES.steps);
    const state: CookState = { ...initialState(4), servings: 8 };
    const html = renderToStaticMarkup(
      createElement(CookPrep, {
        recipe: PANCAKES, state, dispatch: noop, links, profile: null, prefs: DEFAULT_PREFS, setPrefs: noop, voiceAvailable: false,
        notifPermission: 'default', onEnableNotifications: noop, resumable: null, onResume: noop, onStartOver: noop, onStart: noop, onExit: noop,
      })
    );
    const t = text(html);
    expect(t).not.toContain('Heads-up');
    expect(t).toContain('4 cups');
    expect(t).toContain('scaled x2');
    expect(t).toContain('Not available in this browser');
    expect(t).toContain('Enable notifications');
  });

  it('shows the resume banner', () => {
    const links = linkIngredients(RISOTTO.ingredients, RISOTTO.steps);
    const resumable: CookState = { ...initialState(4), phase: 'cooking', stepIndex: 2 };
    const html = renderToStaticMarkup(
      createElement(CookPrep, {
        recipe: RISOTTO, state: initialState(4), dispatch: noop, links, profile: null, prefs: DEFAULT_PREFS, setPrefs: noop, voiceAvailable: true,
        notifPermission: 'granted', onEnableNotifications: noop, resumable, onResume: noop, onStartOver: noop, onStart: noop, onExit: noop,
      })
    );
    expect(text(html)).toContain('(step 3 of 5)');
    expect(text(html)).toContain('Notifications on');
  });

  it('renders the cooking screen: big step, timer chip, ingredient chips, progress and navigation', () => {
    auth.user = null;
    const links = linkIngredients(RISOTTO.ingredients, RISOTTO.steps);
    const specs = RISOTTO.steps.map((s) => extractTimers(s.text));
    const state: CookState = { ...initialState(4), phase: 'cooking', stepIndex: 1, servings: 8 };
    const html = renderToStaticMarkup(
      createElement(CookStepper, {
        recipe: RISOTTO, state, dispatch: noop, now: Date.now(), links, specs, profile: null, prefs: DEFAULT_PREFS, setPrefs: noop, authed: false, unlockAudio: noop, onExit: noop,
      })
    );
    const t = text(html);
    expect(t).toContain('Step 2 of 5');
    expect(t).toContain('toast for 2 minutes');
    expect(t).toContain('Start 2:00 timer');
    expect(t).toContain('You need now');
    expect(t).toContain('½ cup'); // butter: 4 tbsp x2 = 8 tbsp -> 1/2 cup
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="2"');
    expect(t).toContain('Next step');
    expect(t).toContain('Back');
    expect(html).toContain('aria-label="Exit cook mode"');
  });

  it('shows Finish on the last step', () => {
    const links = linkIngredients(RISOTTO.ingredients, RISOTTO.steps);
    const state: CookState = { ...initialState(4), phase: 'cooking', stepIndex: 4 };
    const html = renderToStaticMarkup(
      createElement(CookStepper, {
        recipe: RISOTTO, state, dispatch: noop, now: Date.now(), links, specs: RISOTTO.steps.map((s) => extractTimers(s.text)), profile: null, prefs: DEFAULT_PREFS,
        setPrefs: noop, authed: false, unlockAudio: noop, onExit: noop,
      })
    );
    expect(text(html)).toContain('Finish');
  });

  it('handles a recipe with no steps', () => {
    auth.user = null;
    const html = renderToStaticMarkup(createElement(CookModeClient, { recipe: { ...RISOTTO, steps: [] } }));
    expect(text(html)).toContain('This recipe has no steps yet');
  });
});

describe('timer dock', () => {
  const T0 = 1_700_000_000_000;
  it('renders running, paused and ringing timers', () => {
    const html = renderToStaticMarkup(
      createElement(TimerDock, {
        now: T0 + 5000,
        dispatch: noop,
        stepIndex: 1,
        onUnlockAudio: noop,
        timers: [
          { id: 'a', label: 'Simmer', stepIndex: 1, totalSec: 600, status: 'running', endAt: T0 + 600_000, pausedLeftSec: null },
          { id: 'b', label: 'Rest', stepIndex: 1, totalSec: 300, status: 'paused', endAt: null, pausedLeftSec: 120 },
          { id: 'c', label: 'Bake', stepIndex: 0, totalSec: 60, status: 'ringing', endAt: null, pausedLeftSec: null, sidesLeft: 1 },
        ],
      })
    );
    const t = text(html);
    expect(t).toContain('9:55');
    expect(t).toContain('2:00');
    expect(t).toContain('Bake is done');
    expect(t).toContain('Start side 2');
    expect(t).toContain('Add timer');
    expect(html).toContain('role="alert"');
    expect(html.match(/data-testid="timer-chip"/g)).toHaveLength(2);
  });
});

describe('recipe slot, global assistant and lookup', () => {
  const dto = { _id: '64b000000000000000000002', title: 'Mushroom Risotto', steps: [{ stepNumber: 1, instruction: 'Simmer for 10 minutes.' }, { stepNumber: 2, instruction: 'Rest 5 minutes.' }], prepTime: 10, cookTime: 20 } as unknown as RecipeDTO;

  it('RecipeDetailSlot offers cook mode and the assistant', () => {
    const html = renderToStaticMarkup(createElement(RecipeDetailSlot, { recipe: dto }));
    const t = text(html);
    expect(html).toContain('href="/cook/64b000000000000000000002"');
    expect(t).toContain('Start Cook Mode');
    expect(t).toContain('Ask the assistant about this recipe');
    expect(t).toContain('2 timers detected');
    expect(t).toContain('2 steps, about 30 min');
  });
  it('RecipeDetailSlot disables cook mode when there are no steps', () => {
    const html = renderToStaticMarkup(createElement(RecipeDetailSlot, { recipe: { ...dto, steps: [] } }));
    expect(html).not.toContain('href="/cook/');
    expect(text(html)).toContain('no steps yet');
  });
  it('GlobalAssistant shows the button on normal pages and hides in cook mode and on /assistant', () => {
    nav.path = '/recipes';
    expect(renderToStaticMarkup(createElement(GlobalAssistant))).toContain('data-testid="global-assistant-button"');
    nav.path = '/cook/64b000000000000000000002';
    expect(renderToStaticMarkup(createElement(GlobalAssistant))).toBe('');
    nav.path = '/assistant';
    expect(renderToStaticMarkup(createElement(GlobalAssistant))).toBe('');
    nav.path = '/recipes';
  });
  it('TechniqueLookup renders suggestions', () => {
    const t = text(renderToStaticMarkup(createElement(TechniqueLookup)));
    expect(t).toContain('Look up a cooking term');
    expect(t).toContain('Sauté');
  });
});
