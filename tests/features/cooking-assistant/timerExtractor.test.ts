import { describe, expect, it } from 'vitest';
import { extractTemperatures, extractTimers, formatClock, formatDuration } from '@/features/cooking-assistant/lib/timerExtractor';
import { SEED_STEP_TEXTS as S } from './fixtures';

const one = (text: string) => extractTimers(text)[0];

describe('extractTimers - seed recipe wording', () => {
  it('fry ... for 1 minute', () => {
    const t = one(S.curryPaste);
    expect(t.lowSec).toBe(60);
    expect(t.highSec).toBe(60);
    expect(t.label).toBe('Fry');
    expect(S.curryPaste.slice(t.start, t.end)).toBe('1 minute');
  });
  it('Simmer for 10 minutes', () => {
    const t = one(S.simmer);
    expect(t.lowSec).toBe(600);
    expect(t.label).toBe('Simmer');
  });
  it('stir for 30 seconds', () => expect(one(S.stir).lowSec).toBe(30));
  it('rest for 5 minutes', () => {
    const t = one(S.rest);
    expect(t.lowSec).toBe(300);
    expect(t.label).toBe('Rest');
  });
  it('bake for 60-65 minutes is a range', () => {
    const t = one(S.bake);
    expect([t.lowSec, t.highSec]).toEqual([3600, 3900]);
    expect(t.label).toBe('Bake');
  });
  it('toast for 2 minutes keeps the verb closest to the number', () => {
    const t = one('Cook shallots in butter until soft, add rice and toast for 2 minutes.');
    expect(t.lowSec).toBe(120);
    expect(t.label).toBe('Toast');
  });
});

describe('extractTimers - expressions', () => {
  it.each([
    ['simmer 10-12 minutes', 600, 720],
    ['simmer 10 to 12 mins', 600, 720],
    ['cook for 5 or 6 minutes', 300, 360],
    ['bake 1 hr 15 min', 4500, 4500],
    ['bake 1 hour and 15 minutes', 4500, 4500],
    ['marinate for an hour and a half', 5400, 5400],
    ['rest for half an hour', 1800, 1800],
    ['cook for a minute or two', 60, 120],
    ['boil for a couple of minutes', 120, 120],
    ['simmer for 1½ hours', 5400, 5400],
    ['simmer for 1 1/2 hours', 5400, 5400],
    ['cook for five minutes', 300, 300],
    ['whisk for 2 minutes and 30 seconds', 150, 150],
    ['steam for 45 sec', 45, 45],
    ['soak for 2-3 hours', 7200, 10800],
  ])('%s', (text, low, high) => {
    const t = one(text);
    expect(t).toBeDefined();
    expect([t.lowSec, t.highSec]).toEqual([low, high]);
  });

  it('flags per-side timers', () => {
    const t = one('Grill 2 minutes per side.');
    expect(t.perSide).toBe(true);
    expect(t.label).toContain('side 1 of 2');
  });

  it('finds several timers in one step in order', () => {
    const ts = extractTimers('Boil for 10 minutes, drain, then simmer for 5 minutes.');
    expect(ts.map((t) => t.lowSec)).toEqual([600, 300]);
  });
});

describe('extractTimers - false positives', () => {
  it.each([
    'Preheat oven to 350°F (175°C). Grease a 9x5 inch loaf pan.',
    'pour 1/4 cup batter per pancake',
    'Add 2 cups of flour',
    'Open a 400ml can of coconut milk',
    'mince garlic finely',
    'Fry a second batch',
    'Serve with 2 slices of lime',
    '',
  ])('%s', (text) => expect(extractTimers(text)).toEqual([]));
});

describe('extractTemperatures', () => {
  it('merges a F/C pair into one badge', () => {
    const temps = extractTemperatures(S.preheat);
    expect(temps).toHaveLength(1);
    expect(temps[0]).toMatchObject({ c: 175, f: 350, approx: false });
    expect(S.preheat.slice(temps[0].start, temps[0].end)).toBe('350°F (175°C)');
  });
  it('converts a lone value', () => {
    const [t] = extractTemperatures('Roast at 200°C until golden');
    expect(t.c).toBe(200);
    expect(t.f).toBe(390);
    expect(t.approx).toBe(true);
  });
  it('ignores bare numbers', () => expect(extractTemperatures('Add 350 g flour and 180 ml milk')).toEqual([]));
});

describe('formatters', () => {
  it('formatClock', () => {
    expect(formatClock(45)).toBe('0:45');
    expect(formatClock(750)).toBe('12:30');
    expect(formatClock(3725)).toBe('1:02:05');
  });
  it('formatDuration', () => {
    expect(formatDuration(90)).toBe('1 min 30 s');
    expect(formatDuration(4500)).toBe('1 h 15 min');
  });
});
