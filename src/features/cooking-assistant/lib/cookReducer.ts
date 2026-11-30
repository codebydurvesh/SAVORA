/**
 * Cook-mode state machine (pure, unit-tested) + persistence helpers + ETA.
 *
 * Timers store an absolute `endAt` epoch-ms timestamp (never a decrementing counter): background tabs throttle intervals, so the
 * remaining time is always recomputed as `endAt - now`. State is serialised per recipe so a reload (or the phone going to sleep)
 * does not lose progress; timers that expired while away come back as "ringing".
 */
import type { CookStep } from '../types';
import { extractTimers } from './timerExtractor';

export type Phase = 'prep' | 'cooking' | 'done';
export type TimerStatus = 'running' | 'paused' | 'ringing' | 'dismissed';

export interface CookTimer {
  id: string;
  label: string;
  stepIndex: number;
  totalSec: number;
  status: TimerStatus;
  /** epoch ms; set while running */
  endAt: number | null;
  /** seconds left; set while paused */
  pausedLeftSec: number | null;
  /** for "per side" timers: how many more sides to cook */
  sidesLeft?: number;
}

export interface CookState {
  phase: Phase;
  stepIndex: number;
  servings: number;
  checked: string[];
  timers: CookTimer[];
  visited: number[];
}

export const MAX_TIMERS = 8;
export const STATE_VERSION = 1;
export const STALE_MS = 12 * 60 * 60 * 1000;

export function initialState(servings: number): CookState {
  return { phase: 'prep', stepIndex: 0, servings: Math.max(1, servings), checked: [], timers: [], visited: [0] };
}

export type CookAction =
  | { type: 'RESTORE'; state: CookState }
  | { type: 'START' }
  | { type: 'GOTO'; index: number; stepCount: number }
  | { type: 'NEXT'; stepCount: number }
  | { type: 'BACK' }
  | { type: 'FINISH' }
  | { type: 'RESET'; servings: number }
  | { type: 'SET_SERVINGS'; servings: number }
  | { type: 'TOGGLE_CHECK'; key: string }
  | { type: 'CHECK_ALL'; keys: string[] }
  | { type: 'ADD_TIMER'; timer: Omit<CookTimer, 'status' | 'endAt' | 'pausedLeftSec'>; now: number }
  | { type: 'PAUSE_TIMER'; id: string; now: number }
  | { type: 'RESUME_TIMER'; id: string; now: number }
  | { type: 'PAUSE_ALL'; now: number }
  | { type: 'RESUME_ALL'; now: number }
  | { type: 'ADD_TIME'; id: string; seconds: number; now: number }
  | { type: 'RING'; id: string }
  | { type: 'DISMISS_TIMER'; id: string }
  | { type: 'NEXT_SIDE'; id: string; now: number };

export function remainingSec(t: CookTimer, now: number): number {
  if (t.status === 'paused') return t.pausedLeftSec ?? t.totalSec;
  if (t.status === 'ringing' || t.status === 'dismissed') return 0;
  return Math.max(0, Math.ceil(((t.endAt ?? now) - now) / 1000));
}

const mapTimer = (s: CookState, id: string, fn: (t: CookTimer) => CookTimer): CookState => ({ ...s, timers: s.timers.map((t) => (t.id === id ? fn(t) : t)) });

export function cookReducer(state: CookState, action: CookAction): CookState {
  switch (action.type) {
    case 'RESTORE':
      return action.state;
    case 'RESET':
      return initialState(action.servings);
    case 'START':
      return { ...state, phase: 'cooking' };
    case 'GOTO': {
      const idx = Math.min(Math.max(0, action.index), Math.max(0, action.stepCount - 1));
      return { ...state, phase: 'cooking', stepIndex: idx, visited: state.visited.includes(idx) ? state.visited : [...state.visited, idx] };
    }
    case 'NEXT': {
      if (state.stepIndex >= action.stepCount - 1) return { ...state, phase: 'done' };
      const idx = state.stepIndex + 1;
      return { ...state, stepIndex: idx, visited: state.visited.includes(idx) ? state.visited : [...state.visited, idx] };
    }
    case 'BACK':
      if (state.phase === 'done') return { ...state, phase: 'cooking' };
      return { ...state, stepIndex: Math.max(0, state.stepIndex - 1) };
    case 'FINISH':
      return { ...state, phase: 'done' };
    case 'SET_SERVINGS':
      return { ...state, servings: Math.min(100, Math.max(1, Math.round(action.servings * 2) / 2)) };
    case 'TOGGLE_CHECK':
      return { ...state, checked: state.checked.includes(action.key) ? state.checked.filter((k) => k !== action.key) : [...state.checked, action.key] };
    case 'CHECK_ALL':
      return { ...state, checked: [...new Set([...state.checked, ...action.keys])] };
    case 'ADD_TIMER': {
      const live = state.timers.filter((t) => t.status !== 'dismissed');
      if (live.length >= MAX_TIMERS || action.timer.totalSec <= 0) return state;
      const t: CookTimer = { ...action.timer, status: 'running', endAt: action.now + action.timer.totalSec * 1000, pausedLeftSec: null };
      return { ...state, timers: [...live, t] };
    }
    case 'PAUSE_TIMER':
      return mapTimer(state, action.id, (t) => (t.status === 'running' ? { ...t, status: 'paused', pausedLeftSec: remainingSec(t, action.now), endAt: null } : t));
    case 'RESUME_TIMER':
      return mapTimer(state, action.id, (t) => (t.status === 'paused' ? { ...t, status: 'running', endAt: action.now + (t.pausedLeftSec ?? t.totalSec) * 1000, pausedLeftSec: null } : t));
    case 'PAUSE_ALL':
      return { ...state, timers: state.timers.map((t) => (t.status === 'running' ? { ...t, status: 'paused' as const, pausedLeftSec: remainingSec(t, action.now), endAt: null } : t)) };
    case 'RESUME_ALL':
      return { ...state, timers: state.timers.map((t) => (t.status === 'paused' ? { ...t, status: 'running' as const, endAt: action.now + (t.pausedLeftSec ?? t.totalSec) * 1000, pausedLeftSec: null } : t)) };
    case 'ADD_TIME':
      return mapTimer(state, action.id, (t) => {
        if (t.status === 'paused') return { ...t, pausedLeftSec: (t.pausedLeftSec ?? 0) + action.seconds, totalSec: t.totalSec + action.seconds };
        // a ringing / dismissed timer restarts from the added time
        if (t.status === 'ringing' || t.status === 'dismissed') return { ...t, status: 'running', endAt: action.now + action.seconds * 1000, totalSec: action.seconds };
        return { ...t, endAt: (t.endAt ?? action.now) + action.seconds * 1000, totalSec: t.totalSec + action.seconds };
      });
    case 'RING':
      return mapTimer(state, action.id, (t) => (t.status === 'running' ? { ...t, status: 'ringing', endAt: null } : t));
    case 'DISMISS_TIMER':
      return { ...state, timers: state.timers.filter((t) => t.id !== action.id) };
    case 'NEXT_SIDE':
      return mapTimer(state, action.id, (t) =>
        t.sidesLeft && t.sidesLeft > 0
          ? { ...t, status: 'running', endAt: action.now + t.totalSec * 1000, sidesLeft: t.sidesLeft - 1, label: t.label.replace(/side \d of \d/, (m) => m.replace(/\d of/, '2 of')) }
          : t
      );
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------------------------------------------------

export interface PersistedCook {
  v: number;
  savedAt: number;
  state: CookState;
}

export const storageKey = (recipeId: string) => `savora:cook:v${STATE_VERSION}:${recipeId}`;

export function serialise(state: CookState, now = Date.now()): string {
  const payload: PersistedCook = { v: STATE_VERSION, savedAt: now, state };
  return JSON.stringify(payload);
}

/** Parse saved state; returns null when missing, corrupt, stale (> 12 h) or from another version. Expired running timers become ringing. */
export function hydrate(raw: string | null, now = Date.now(), stepCount = Infinity): CookState | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as PersistedCook;
    if (!p || p.v !== STATE_VERSION || typeof p.savedAt !== 'number' || now - p.savedAt > STALE_MS || !p.state) return null;
    const s = p.state;
    if (!['prep', 'cooking', 'done'].includes(s.phase) || !Array.isArray(s.timers) || !Array.isArray(s.checked)) return null;
    const timers = s.timers
      .filter((t) => t && typeof t.id === 'string' && typeof t.totalSec === 'number')
      .map((t) => (t.status === 'running' && t.endAt !== null && t.endAt <= now ? { ...t, status: 'ringing' as const, endAt: null } : t));
    return {
      phase: s.phase === 'done' ? 'cooking' : s.phase,
      stepIndex: Math.min(Math.max(0, Number(s.stepIndex) || 0), Math.max(0, stepCount - 1)),
      servings: Number(s.servings) > 0 ? Number(s.servings) : 1,
      checked: s.checked.filter((k) => typeof k === 'string'),
      timers,
      visited: Array.isArray(s.visited) ? s.visited.filter((n) => Number.isInteger(n)) : [0],
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Estimated time remaining
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Weight w_i = (longest timer lower bound in step i) + 60 s. remaining = (sum_{i>=cur} w_i / sum w_i) * max(sum w_i, (prep+cook) * 60).
 * Running timers in the current step reduce the current step's weight to what is left on them.
 */
export function estimateRemainingSec(
  steps: CookStep[],
  stepIndex: number,
  totalMinutes: number,
  timers: CookTimer[] = [],
  now = Date.now()
): number {
  if (steps.length === 0) return 0;
  const weights = steps.map((s) => Math.max(0, ...extractTimers(s.text).map((t) => t.lowSec)) + 60);
  const total = weights.reduce((a, b) => a + b, 0);
  const scale = Math.max(total, totalMinutes * 60) / total;
  let rest = 0;
  for (let i = stepIndex; i < steps.length; i++) rest += weights[i];
  const runningHere = timers.filter((t) => t.stepIndex === stepIndex && t.status === 'running').reduce((m, t) => Math.max(m, remainingSec(t, now)), 0);
  if (runningHere > 0) rest = rest - weights[stepIndex] + Math.min(weights[stepIndex], runningHere + 60);
  return Math.round(rest * scale);
}
