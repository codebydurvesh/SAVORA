import { describe, expect, it } from 'vitest';
import {
  cookReducer,
  estimateRemainingSec,
  hydrate,
  initialState,
  MAX_TIMERS,
  remainingSec,
  serialise,
  STALE_MS,
  type CookAction,
  type CookState,
} from '@/features/cooking-assistant/lib/cookReducer';
import { RISOTTO } from './fixtures';

const T0 = 1_700_000_000_000;
const run = (s: CookState, ...actions: CookAction[]) => actions.reduce(cookReducer, s);
const timer = (id = 't1', total = 600, extra: Record<string, unknown> = {}) => ({ id, label: 'Simmer', stepIndex: 1, totalSec: total, ...extra });

describe('navigation', () => {
  it('starts, moves and clamps', () => {
    let s = initialState(4);
    expect(s.phase).toBe('prep');
    s = run(s, { type: 'START' });
    expect(s.phase).toBe('cooking');
    s = run(s, { type: 'BACK' });
    expect(s.stepIndex).toBe(0);
    s = run(s, { type: 'NEXT', stepCount: 3 }, { type: 'NEXT', stepCount: 3 });
    expect(s.stepIndex).toBe(2);
    expect(s.visited).toEqual([0, 1, 2]);
    s = run(s, { type: 'NEXT', stepCount: 3 });
    expect(s.phase).toBe('done');
    s = run(s, { type: 'BACK' });
    expect(s.phase).toBe('cooking');
    s = run(s, { type: 'GOTO', index: 99, stepCount: 3 });
    expect(s.stepIndex).toBe(2);
    s = run(s, { type: 'GOTO', index: -4, stepCount: 3 });
    expect(s.stepIndex).toBe(0);
  });
  it('servings and checklist', () => {
    let s = run(initialState(4), { type: 'SET_SERVINGS', servings: 0 });
    expect(s.servings).toBe(1);
    s = run(s, { type: 'SET_SERVINGS', servings: 2.7 });
    expect(s.servings).toBe(2.5);
    s = run(s, { type: 'TOGGLE_CHECK', key: 'a' }, { type: 'TOGGLE_CHECK', key: 'b' }, { type: 'TOGGLE_CHECK', key: 'a' });
    expect(s.checked).toEqual(['b']);
    s = run(s, { type: 'CHECK_ALL', keys: ['a', 'b', 'c'] });
    expect(s.checked.sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('timers', () => {
  it('computes remaining time from timestamps, not counters', () => {
    const s = run(initialState(2), { type: 'ADD_TIMER', timer: timer(), now: T0 });
    expect(remainingSec(s.timers[0], T0)).toBe(600);
    expect(remainingSec(s.timers[0], T0 + 125_400)).toBe(475);
    expect(remainingSec(s.timers[0], T0 + 9_999_999)).toBe(0);
  });
  it('pause / resume preserves the time left', () => {
    let s = run(initialState(2), { type: 'ADD_TIMER', timer: timer(), now: T0 });
    s = run(s, { type: 'PAUSE_TIMER', id: 't1', now: T0 + 100_000 });
    expect(s.timers[0].status).toBe('paused');
    expect(remainingSec(s.timers[0], T0 + 900_000)).toBe(500);
    s = run(s, { type: 'RESUME_TIMER', id: 't1', now: T0 + 900_000 });
    expect(s.timers[0].status).toBe('running');
    expect(remainingSec(s.timers[0], T0 + 900_000 + 200_000)).toBe(300);
  });
  it('pause all / resume all', () => {
    let s = run(initialState(2), { type: 'ADD_TIMER', timer: timer('a'), now: T0 }, { type: 'ADD_TIMER', timer: timer('b', 60), now: T0 });
    s = run(s, { type: 'PAUSE_ALL', now: T0 + 10_000 });
    expect(s.timers.map((t) => t.status)).toEqual(['paused', 'paused']);
    s = run(s, { type: 'RESUME_ALL', now: T0 + 20_000 });
    expect(s.timers.map((t) => t.status)).toEqual(['running', 'running']);
    expect(remainingSec(s.timers[1], T0 + 20_000)).toBe(50);
  });
  it('add time extends running, paused and ringing timers', () => {
    let s = run(initialState(2), { type: 'ADD_TIMER', timer: timer(), now: T0 }, { type: 'ADD_TIME', id: 't1', seconds: 60, now: T0 });
    expect(remainingSec(s.timers[0], T0)).toBe(660);
    s = run(s, { type: 'PAUSE_TIMER', id: 't1', now: T0 }, { type: 'ADD_TIME', id: 't1', seconds: 30, now: T0 });
    expect(remainingSec(s.timers[0], T0)).toBe(690);
    s = run(s, { type: 'RESUME_TIMER', id: 't1', now: T0 }, { type: 'RING', id: 't1' });
    expect(s.timers[0].status).toBe('ringing');
    s = run(s, { type: 'ADD_TIME', id: 't1', seconds: 120, now: T0 + 5000 });
    expect(s.timers[0].status).toBe('running');
    expect(remainingSec(s.timers[0], T0 + 5000)).toBe(120);
  });
  it('ring then dismiss; ringing ignores pause', () => {
    let s = run(initialState(2), { type: 'ADD_TIMER', timer: timer(), now: T0 }, { type: 'RING', id: 't1' });
    s = run(s, { type: 'PAUSE_TIMER', id: 't1', now: T0 });
    expect(s.timers[0].status).toBe('ringing');
    s = run(s, { type: 'DISMISS_TIMER', id: 't1' });
    expect(s.timers).toEqual([]);
  });
  it('enforces the concurrent timer cap and rejects empty timers', () => {
    let s = initialState(2);
    for (let i = 0; i < MAX_TIMERS + 3; i++) s = run(s, { type: 'ADD_TIMER', timer: timer(`t${i}`), now: T0 });
    expect(s.timers).toHaveLength(MAX_TIMERS);
    expect(run(initialState(2), { type: 'ADD_TIMER', timer: timer('z', 0), now: T0 }).timers).toEqual([]);
  });
  it('timers survive step changes', () => {
    const s = run(initialState(2), { type: 'START' }, { type: 'ADD_TIMER', timer: timer(), now: T0 }, { type: 'NEXT', stepCount: 5 }, { type: 'NEXT', stepCount: 5 });
    expect(s.timers).toHaveLength(1);
    expect(s.stepIndex).toBe(2);
  });
  it('per-side timers restart for side 2', () => {
    let s = run(initialState(2), { type: 'ADD_TIMER', timer: { ...timer('p', 120), label: 'Grill (side 1 of 2)', sidesLeft: 1 }, now: T0 }, { type: 'RING', id: 'p' });
    s = run(s, { type: 'NEXT_SIDE', id: 'p', now: T0 + 130_000 });
    expect(s.timers[0].status).toBe('running');
    expect(s.timers[0].sidesLeft).toBe(0);
    expect(s.timers[0].label).toContain('side 2 of 2');
    expect(remainingSec(s.timers[0], T0 + 130_000)).toBe(120);
  });
});

describe('persistence', () => {
  it('round-trips state', () => {
    const s = run(initialState(4), { type: 'START' }, { type: 'NEXT', stepCount: 5 }, { type: 'TOGGLE_CHECK', key: 'x' }, { type: 'ADD_TIMER', timer: timer(), now: T0 });
    const back = hydrate(serialise(s, T0), T0 + 1000, 5)!;
    expect(back.stepIndex).toBe(1);
    expect(back.checked).toEqual(['x']);
    expect(back.timers[0].status).toBe('running');
  });
  it('drops stale, corrupt and foreign-version state', () => {
    const raw = serialise(initialState(2), T0);
    expect(hydrate(raw, T0 + STALE_MS + 1)).toBeNull();
    expect(hydrate('{not json')).toBeNull();
    expect(hydrate(null)).toBeNull();
    expect(hydrate(JSON.stringify({ v: 99, savedAt: T0, state: initialState(2) }), T0)).toBeNull();
    expect(hydrate(JSON.stringify({ v: 1, savedAt: T0, state: { phase: 'nope' } }), T0)).toBeNull();
  });
  it('turns timers that expired while away into ringing, and reopens a finished session', () => {
    let s = run(initialState(2), { type: 'START' }, { type: 'ADD_TIMER', timer: timer('a', 60), now: T0 }, { type: 'ADD_TIMER', timer: timer('b', 3600), now: T0 }, { type: 'FINISH' });
    s = { ...s, stepIndex: 40 };
    const back = hydrate(serialise(s, T0), T0 + 5 * 60_000, 5)!;
    expect(back.timers.find((t) => t.id === 'a')!.status).toBe('ringing');
    expect(back.timers.find((t) => t.id === 'b')!.status).toBe('running');
    expect(back.phase).toBe('cooking');
    expect(back.stepIndex).toBe(4);
  });
});

describe('estimateRemainingSec', () => {
  it('decreases as steps complete and respects the recipe total', () => {
    const total = RISOTTO.prepTime + RISOTTO.cookTime;
    const at0 = estimateRemainingSec(RISOTTO.steps, 0, total);
    const at3 = estimateRemainingSec(RISOTTO.steps, 3, total);
    const at4 = estimateRemainingSec(RISOTTO.steps, 4, total);
    expect(at0).toBeGreaterThanOrEqual(total * 60 - 5);
    expect(at3).toBeLessThan(at0);
    expect(at4).toBeLessThan(at3);
    expect(estimateRemainingSec([], 0, 10)).toBe(0);
  });
  it('shrinks the current step when a timer is running', () => {
    const base = estimateRemainingSec(RISOTTO.steps, 1, 45);
    const withTimer = estimateRemainingSec(
      RISOTTO.steps,
      1,
      45,
      [{ id: 't', label: 'Toast', stepIndex: 1, totalSec: 120, status: 'running', endAt: T0 + 20_000, pausedLeftSec: null }],
      T0
    );
    expect(withTimer).toBeLessThan(base);
  });
});
