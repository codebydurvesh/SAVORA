/**
 * Voice-command intent parser.
 *
 * Pipeline: lowercase -> strip punctuation -> spoken numbers to digits -> wake word -> filler words -> fuzzy keyword repair
 * (Levenshtein <= 1 against the command vocabulary) -> ordered rule table -> question heuristic -> unknown.
 *
 * Every command rule is ANCHORED (the whole utterance must match, `maxWords` bounded) so "add the onions next" is not "next".
 * In hands-free mode only commands (or questions prefixed by the wake word) are acted on, so kitchen chatter is ignored.
 */
import { levenshtein } from '@/lib/food';
import { normaliseSpokenNumbers } from './numberWords';

export type VoiceIntent =
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'repeat' }
  | { type: 'goto'; n: number }
  | { type: 'start_timer'; seconds?: number }
  | { type: 'add_time'; seconds: number }
  | { type: 'stop_timers' }
  | { type: 'pause_timers' }
  | { type: 'resume_timers' }
  | { type: 'read_ingredients' }
  | { type: 'how_much'; query: string }
  | { type: 'servings'; n: number }
  | { type: 'stop_speaking' }
  | { type: 'mute' }
  | { type: 'unmute' }
  | { type: 'ask'; text: string }
  | { type: 'unknown' };

export interface ParsedIntent {
  intent: VoiceIntent;
  hadWakeWord: boolean;
  confidence: number;
  raw: string;
}

const WAKE_RE = /^(?:hey |ok |okay )?(?:savora|savoura|sarova|savera|chef|assistant)\b[ ,]*/i;
const FILLER_RE = /\b(?:please|okay|ok|hey|um|uh|erm|now|just|the|a|an|my|can you|could you|would you|will you|go ahead and|i want to|i would like to|lets|let us)\b/g;
const VOCAB = ['next', 'back', 'previous', 'repeat', 'continue', 'forward', 'timer', 'timers', 'ingredients', 'minutes', 'minute', 'seconds', 'again', 'start', 'pause', 'resume', 'cancel', 'step', 'skip', 'stop', 'servings'];
const UNIT_SEC: Record<string, number> = { h: 3600, m: 60, s: 1 };
const unitSec = (u: string) => UNIT_SEC[u[0]] ?? 60;
const DUR = String.raw`(\d+(?:\.\d+)?) ?(hours?|hrs?|minutes?|mins?|seconds?|secs?)`;

interface Rule {
  re: RegExp;
  maxWords: number;
  build: (m: RegExpMatchArray) => VoiceIntent;
}

const RULES: Rule[] = [
  { re: /^(?:go to )?(?:next|continue|forward|move on|go on|done|finished|skip)(?: step)?$/, maxWords: 4, build: () => ({ type: 'next' }) },
  { re: /^(?:go )?(?:back|previous|last step|step back|go back a step)(?: step)?$/, maxWords: 4, build: () => ({ type: 'back' }) },
  { re: /^(?:repeat|repeat that|repeat step|say that again|say again|again|read again|read that again|read it again|what was that|read step|read aloud|read)$/, maxWords: 4, build: () => ({ type: 'repeat' }) },
  { re: /^(?:go to |jump to |skip to )?step (\d{1,3})$/, maxWords: 4, build: (m) => ({ type: 'goto', n: Number(m[1]) }) },
  { re: new RegExp(`^(?:start|set|begin|run)(?: a)? ?timer for ${DUR}$`), maxWords: 7, build: (m) => ({ type: 'start_timer', seconds: Math.round(Number(m[1]) * unitSec(m[2])) }) },
  { re: new RegExp(`^(?:start|set|begin) ${DUR} timer$`), maxWords: 5, build: (m) => ({ type: 'start_timer', seconds: Math.round(Number(m[1]) * unitSec(m[2])) }) },
  { re: new RegExp(`^timer(?: for)? ${DUR}$`), maxWords: 5, build: (m) => ({ type: 'start_timer', seconds: Math.round(Number(m[1]) * unitSec(m[2])) }) },
  { re: /^(?:start|set|begin|run)(?: the| this| step)* ?timer$|^timer$/, maxWords: 4, build: () => ({ type: 'start_timer' }) },
  { re: new RegExp(`^add ${DUR}(?: more| to timer| to timers)?$`), maxWords: 6, build: (m) => ({ type: 'add_time', seconds: Math.round(Number(m[1]) * unitSec(m[2])) }) },
  { re: /^(?:add|give me)(?: another| extra| one more)? (minute|minutes)$/, maxWords: 4, build: () => ({ type: 'add_time', seconds: 60 }) },
  { re: /^(?:stop|cancel|clear|dismiss|silence|turn off)(?: all)? ?(?:timers?|alarms?|ringing)$/, maxWords: 4, build: () => ({ type: 'stop_timers' }) },
  { re: /^pause(?: all)? ?timers?$/, maxWords: 3, build: () => ({ type: 'pause_timers' }) },
  { re: /^(?:resume|unpause|continue)(?: all)? ?timers?$/, maxWords: 3, build: () => ({ type: 'resume_timers' }) },
  { re: /^(?:read|list|what are|show)?(?: out)? ?(?:ingredients?|mise en place)(?: list)?$/, maxWords: 5, build: () => ({ type: 'read_ingredients' }) },
  { re: /^(?:make it for|scale to|scale for|serves?|cook for|for) (\d{1,2})(?: servings?| people| persons?)?$/, maxWords: 5, build: (m) => ({ type: 'servings', n: Number(m[1]) }) },
  { re: /^(?:stop|quiet|silence|shush|be quiet|stop talking|stop speaking|shut up)$/, maxWords: 3, build: () => ({ type: 'stop_speaking' }) },
  { re: /^(?:mute|stop reading|stop read aloud|no voice|quiet mode)$/, maxWords: 3, build: () => ({ type: 'mute' }) },
  { re: /^(?:unmute|start reading|read aloud on|talk to me|voice on)$/, maxWords: 4, build: () => ({ type: 'unmute' }) },
  { re: /^how (?:much|many) (.+?)(?: do i need| should i add| to add| in total| are needed| for this)?$/, maxWords: 9, build: (m) => ({ type: 'how_much', query: m[1].trim() }) },
];

const QUESTION_START = /^(?:what|whats|how|can|could|is|are|do|does|why|when|where|should|which|will|would|am)\b/;

function normalise(raw: string): { text: string; wake: boolean } {
  let t = raw.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9. ]+/g, ' ');
  t = normaliseSpokenNumbers(t).replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
  let wake = false;
  const m = t.match(WAKE_RE);
  if (m) {
    wake = true;
    t = t.slice(m[0].length).trim();
  }
  return { text: t, wake };
}

/** Repair near-miss words ("nexxt", "previus", "timmer") against the command vocabulary. */
function repair(words: string[]): { words: string[]; fuzzy: boolean } {
  let fuzzy = false;
  const out = words.map((w) => {
    if (w.length < 4 || VOCAB.includes(w) || /\d/.test(w)) return w;
    for (const v of VOCAB) {
      if (Math.abs(v.length - w.length) <= 1 && levenshtein(w, v, 1) <= 1) {
        fuzzy = true;
        return v;
      }
    }
    return w;
  });
  return { words: out, fuzzy };
}

export function parseIntent(raw: string): ParsedIntent {
  const original = (raw ?? '').trim();
  if (!original) return { intent: { type: 'unknown' }, hadWakeWord: false, confidence: 0, raw: original };
  const { text, wake } = normalise(original);
  const stripped = text.replace(FILLER_RE, ' ').replace(/\s+/g, ' ').trim();
  const { words, fuzzy } = repair(stripped.split(' ').filter(Boolean));
  const candidate = words.join(' ');

  if (candidate) {
    for (const rule of RULES) {
      if (words.length > rule.maxWords) continue;
      const m = candidate.match(rule.re);
      if (m) return { intent: rule.build(m), hadWakeWord: wake, confidence: fuzzy ? 0.75 : 0.9, raw: original };
    }
  }
  if (text && (QUESTION_START.test(text) || /\?\s*$/.test(original))) {
    return { intent: { type: 'ask', text: original.replace(WAKE_RE, '').trim() }, hadWakeWord: wake, confidence: 0.6, raw: original };
  }
  return { intent: { type: 'unknown' }, hadWakeWord: wake, confidence: 0, raw: original };
}

export type ListenMode = 'push' | 'handsfree';

/** Hands-free: commands always; questions only with the wake word. Push-to-talk: everything recognised. */
export function shouldAct(p: ParsedIntent, mode: ListenMode): boolean {
  if (p.intent.type === 'unknown') return false;
  if (mode === 'push') return true;
  if (p.intent.type === 'ask') return p.hadWakeWord;
  return true;
}
