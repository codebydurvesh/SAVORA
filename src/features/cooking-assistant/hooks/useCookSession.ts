'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { CookRecipe } from '../types';
import { cookReducer, hydrate, initialState, serialise, storageKey, type CookAction, type CookState } from '../lib/cookReducer';

/** Cook-mode state + localStorage persistence (per recipe). A fresh saved session is offered as `resumable` instead of being applied silently. */
export function useCookSession(recipe: CookRecipe): {
  state: CookState;
  dispatch: (a: CookAction) => void;
  resumable: CookState | null;
  resume: () => void;
  startOver: () => void;
} {
  const [state, dispatch] = useReducer(cookReducer, recipe.servings, initialState);
  const [resumable, setResumable] = useState<CookState | null>(null);
  const ready = useRef(false);
  const key = storageKey(recipe.id);

  useEffect(() => {
    try {
      const saved = hydrate(window.localStorage.getItem(key), Date.now(), recipe.steps.length);
      if (saved && (saved.phase === 'cooking' || saved.checked.length > 0 || saved.timers.length > 0)) setResumable(saved);
    } catch {
      /* storage unavailable (private mode): start fresh */
    }
    ready.current = true;
  }, [key, recipe.steps.length]);

  useEffect(() => {
    if (!ready.current) return;
    try {
      if (state.phase === 'done') {
        window.localStorage.removeItem(key);
        return;
      }
      const pristine = state.phase === 'prep' && state.checked.length === 0 && state.timers.length === 0 && state.servings === recipe.servings;
      if (!pristine) window.localStorage.setItem(key, serialise(state));
    } catch {
      /* ignore */
    }
  }, [state, key, recipe.servings]);

  const resume = useCallback(() => {
    if (resumable) dispatch({ type: 'RESTORE', state: resumable });
    setResumable(null);
  }, [resumable]);

  const startOver = useCallback(() => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    setResumable(null);
  }, [key]);

  return { state, dispatch, resumable, resume, startOver };
}
