import { describe, expect, it } from 'vitest';
import { parseIntent, shouldAct } from '@/features/cooking-assistant/lib/intentParser';
import { normaliseSpokenNumbers } from '@/features/cooking-assistant/lib/numberWords';

const type = (s: string) => parseIntent(s).intent.type;

describe('normaliseSpokenNumbers', () => {
  it('turns words into digits', () => {
    expect(normaliseSpokenNumbers('ten minutes')).toBe('10 minutes');
    expect(normaliseSpokenNumbers('forty five seconds')).toBe('45 seconds');
    expect(normaliseSpokenNumbers('an hour and a half')).toBe('90 minutes');
    expect(normaliseSpokenNumbers('half an hour')).toBe('30 minutes');
    expect(normaliseSpokenNumbers('a couple of minutes')).toBe('2 minutes');
    expect(normaliseSpokenNumbers('a minute')).toBe('1 minute');
  });
});

describe('parseIntent - commands', () => {
  it.each([
    ['next', 'next'], ['Next step', 'next'], ['continue', 'next'], ['okay next', 'next'], ['done', 'next'], ['go to next step', 'next'],
    ['back', 'back'], ['go back', 'back'], ['previous step', 'back'], ['last step', 'back'],
    ['repeat', 'repeat'], ['repeat that', 'repeat'], ['say that again', 'repeat'], ['read it again', 'repeat'], ['what was that', 'repeat'],
    ['start timer', 'start_timer'], ['set a timer', 'start_timer'], ['start the timer', 'start_timer'],
    ['stop the timers', 'stop_timers'], ['cancel timer', 'stop_timers'], ['dismiss alarm', 'stop_timers'],
    ['pause timers', 'pause_timers'], ['resume the timer', 'resume_timers'],
    ['read the ingredients', 'read_ingredients'], ['ingredients', 'read_ingredients'], ['what are the ingredients', 'read_ingredients'],
    ['stop', 'stop_speaking'], ['be quiet', 'stop_speaking'], ['mute', 'mute'], ['unmute', 'unmute'],
  ])('%s -> %s', (utterance, expected) => expect(type(utterance)).toBe(expected));

  it('parses go-to-step', () => {
    expect(parseIntent('go to step 3').intent).toEqual({ type: 'goto', n: 3 });
    expect(parseIntent('step two').intent).toEqual({ type: 'goto', n: 2 });
  });
  it('parses timers with spoken durations', () => {
    expect(parseIntent('set a timer for ten minutes').intent).toEqual({ type: 'start_timer', seconds: 600 });
    expect(parseIntent('start timer for 30 seconds').intent).toEqual({ type: 'start_timer', seconds: 30 });
    expect(parseIntent('set 5 minute timer').intent).toEqual({ type: 'start_timer', seconds: 300 });
    expect(parseIntent('timer for an hour and a half').intent).toEqual({ type: 'start_timer', seconds: 5400 });
  });
  it('parses add-time and servings', () => {
    expect(parseIntent('add two minutes').intent).toEqual({ type: 'add_time', seconds: 120 });
    expect(parseIntent('add another minute').intent).toEqual({ type: 'add_time', seconds: 60 });
    expect(parseIntent('make it for six').intent).toEqual({ type: 'servings', n: 6 });
    expect(parseIntent('scale to 8 servings').intent).toEqual({ type: 'servings', n: 8 });
  });
  it('parses how-much questions', () => {
    expect(parseIntent('how much salt').intent).toEqual({ type: 'how_much', query: 'salt' });
    expect(parseIntent('How much butter do I need?').intent).toEqual({ type: 'how_much', query: 'butter' });
    expect(parseIntent('how many eggs').intent).toEqual({ type: 'how_much', query: 'eggs' });
  });
});

describe('parseIntent - robustness', () => {
  it('repairs near-miss words (Levenshtein 1)', () => {
    expect(type('nexxt step')).toBe('next');
    expect(type('previus')).toBe('back');
    expect(type('repeet')).toBe('repeat');
    expect(type('start timmer')).toBe('start_timer');
  });
  it('does not treat sentences containing a command word as the command', () => {
    expect(type('add the onions next')).toBe('unknown');
    expect(type('the back burner is too hot')).toBe('unknown');
    expect(type('I will repeat the whole thing tomorrow after dinner')).not.toBe('repeat');
  });
  it('turns open questions into ask', () => {
    expect(parseIntent("what's next?").intent).toEqual({ type: 'ask', text: "what's next?" });
    expect(type('how do I know when it is done')).toBe('ask');
    expect(type('can I use butter instead')).toBe('ask');
    expect(type('is this gluten free?')).toBe('ask');
  });
  it('detects and strips the wake word', () => {
    const p = parseIntent('Savora, next step');
    expect(p.hadWakeWord).toBe(true);
    expect(p.intent.type).toBe('next');
    const q = parseIntent('hey chef how long should I simmer this');
    expect(q.hadWakeWord).toBe(true);
    expect(q.intent).toMatchObject({ type: 'ask', text: 'how long should I simmer this' });
  });
  it('returns unknown for garbage and empty input', () => {
    expect(type('')).toBe('unknown');
    expect(type('   ')).toBe('unknown');
    expect(type('blah blah banana')).toBe('unknown');
    expect(parseIntent('???').intent.type).toBe('unknown');
  });
});

describe('shouldAct', () => {
  it('push-to-talk accepts everything recognised', () => {
    expect(shouldAct(parseIntent('how long to simmer'), 'push')).toBe(true);
    expect(shouldAct(parseIntent('banana'), 'push')).toBe(false);
  });
  it('hands-free ignores questions without the wake word', () => {
    expect(shouldAct(parseIntent('how long to simmer'), 'handsfree')).toBe(false);
    expect(shouldAct(parseIntent('savora how long to simmer'), 'handsfree')).toBe(true);
    expect(shouldAct(parseIntent('next'), 'handsfree')).toBe(true);
  });
});
