/**
 * Timer and temperature extraction from free-text recipe steps.
 *
 *   extractTimers("Simmer for 10-12 minutes")  -> [{ lowSec: 600, highSec: 720, label: 'Simmer', ... }]
 *   extractTemperatures("Preheat to 350°F (175°C)") -> [{ c: 175, f: 350 }]
 *
 * Algorithm (single linear pass per step, O(n)): a global regex finds DURATION ATOMS ("10-12 minutes", "1 hr", "half an hour"),
 * neighbouring atoms joined by "," / "and" / "&" with strictly decreasing units are merged ("1 hr 15 min" = 4500 s), then each
 * span gets a label (nearest cooking verb before it) and a per-side flag. Offsets index the ORIGINAL text (the lower-cased
 * copy is length-preserving), so the UI can render timer chips inline.
 */
import type { TempSpec, TimerSpec } from '../types';
import { NUMBER_WORD_SRC, wordToNumber } from './numberWords';

const UNICODE_FRACTIONS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const UNIT_SEC: Record<string, number> = { h: 3600, m: 60, s: 1 };

const NUM = `(?:\\d+\\s+\\d\\/\\d|\\d+(?:\\.\\d+)?\\s?[½¼¾⅓⅔]|\\d+(?:\\.\\d+)?|\\d\\/\\d|[½¼¾⅓⅔]|(?:a|an)\\b|${NUMBER_WORD_SRC}\\b)`;
const UNIT = '(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b';
// NUM [(-|to|or) NUM] UNIT
const ATOM_RE = new RegExp(`\\b(${NUM})\\s*(?:(?:-|to|or)\\s*(${NUM})\\s*)?${UNIT}`, 'gi');
const HALF_AND_RE = new RegExp(`\\b(\\d+|a|an|one)\\s+and\\s+a\\s+half\\s+${UNIT}`, 'gi');
const HALF_HOUR_RE = /\bhalf an? hour\b/gi;
const COUPLE_RE = new RegExp(`\\b(?:a\\s+)?couple\\s+(?:of\\s+)?${UNIT}`, 'gi');

function parseNum(raw: string): number {
  const s = raw.trim().toLowerCase();
  if (s === 'a' || s === 'an') return 1;
  let m = s.match(/^(\d+)\s+(\d)\/(\d)$/);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = s.match(/^(\d+(?:\.\d+)?)\s?([½¼¾⅓⅔])$/);
  if (m) return Number(m[1]) + UNICODE_FRACTIONS[m[2]];
  m = s.match(/^(\d)\/(\d)$/);
  if (m) return Number(m[1]) / Number(m[2]);
  if (s in UNICODE_FRACTIONS) return UNICODE_FRACTIONS[s];
  const n = Number(s);
  if (Number.isFinite(n)) return n;
  return wordToNumber(s) ?? 0;
}

function unitSec(u: string): number {
  return UNIT_SEC[u.toLowerCase()[0]] ?? 60;
}

interface Atom {
  start: number;
  end: number;
  low: number;
  high: number;
  unit: number;
}

const VERB_SRC: [string, string][] = [
  ['saut[eé]', 'Sauté'], ['simmer', 'Simmer'], ['bak(?:e|ing)', 'Bake'], ['boil', 'Boil'], ['fry|frying|fried', 'Fry'],
  ['rest|stand|sit', 'Rest'], ['marinat', 'Marinate'], ['chill|refrigerat|freez', 'Chill'], ['cool', 'Cool'], ['knead', 'Knead'],
  ['soak', 'Soak'], ['steep', 'Steep'], ['toast', 'Toast'], ['roast', 'Roast'], ['grill|broil', 'Grill'], ['prov(?:e|ing)|proof|rise', 'Proof'],
  ['steam', 'Steam'], ['blanch', 'Blanch'], ['sear|brown', 'Sear'], ['poach', 'Poach'], ['cook', 'Cook'], ['stir', 'Stir'],
  ['whisk|beat', 'Whisk'], ['heat|warm', 'Heat'], ['mix|combine', 'Mix'],
];
const VERBS: [RegExp, string][] = VERB_SRC.map(([src, label]) => [new RegExp(String.raw`\b(?:${src})`, 'g'), label]);

/** Label = the cooking verb closest before the timer text (within 60 chars), else "Timer". */
function labelFor(lower: string, start: number): string {
  const window = lower.slice(Math.max(0, start - 60), start);
  let best = -1;
  let label = 'Timer';
  for (const [re, name] of VERBS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(window))) {
      if (m.index > best) {
        best = m.index;
        label = name;
      }
    }
  }
  return label;
}

/** Extract every duration in `text` as a timer spec (sorted by position, non-overlapping). */
export function extractTimers(text: string): TimerSpec[] {
  if (!text) return [];
  const lower = text.toLowerCase().replace(/[–—]/g, '-');
  const atoms: Atom[] = [];
  const taken = (s: number, e: number) => atoms.some((a) => s < a.end && e > a.start);

  // 1) special phrases first (they would otherwise be mis-read by the generic atom regex)
  for (const m of lower.matchAll(HALF_AND_RE)) {
    const unit = unitSec(m[2]);
    const v = (m[1] === 'a' || m[1] === 'an' ? 1 : Number(m[1])) + 0.5;
    atoms.push({ start: m.index!, end: m.index! + m[0].length, low: v * unit, high: v * unit, unit });
  }
  for (const m of lower.matchAll(HALF_HOUR_RE)) {
    if (!taken(m.index!, m.index! + m[0].length)) atoms.push({ start: m.index!, end: m.index! + m[0].length, low: 1800, high: 1800, unit: 3600 });
  }
  for (const m of lower.matchAll(COUPLE_RE)) {
    if (taken(m.index!, m.index! + m[0].length)) continue;
    const unit = unitSec(m[1]);
    atoms.push({ start: m.index!, end: m.index! + m[0].length, low: 2 * unit, high: 2 * unit, unit });
  }
  // 2) generic "NUM [- NUM] UNIT"
  for (const m of lower.matchAll(ATOM_RE)) {
    const start = m.index!;
    let end = start + m[0].length;
    if (taken(start, end)) continue;
    const unit = unitSec(m[3]);
    // "a second batch" is not a timer
    if (/^(a|an)$/i.test(m[1]) && unit === 1) continue;
    let low = parseNum(m[1]);
    let high = m[2] ? parseNum(m[2]) : low;
    if (!(low > 0) || !(high > 0)) continue;
    if (high < low) [low, high] = [high, low];
    // "a minute or two"
    const orTwo = lower.slice(end).match(/^\s+or\s+(two|three|a few)\b/);
    if (orTwo && !m[2]) {
      high = orTwo[1] === 'two' ? 2 : 3;
      end += orTwo[0].length;
    }
    // "an hour and a half"
    const andHalf = lower.slice(end).match(/^\s+and\s+a\s+half\b/);
    if (andHalf && !m[2]) {
      low += 0.5;
      high += 0.5;
      end += andHalf[0].length;
    }
    atoms.push({ start, end, low: low * unit, high: high * unit, unit });
  }
  atoms.sort((a, b) => a.start - b.start);

  // 3) merge "1 hr 15 min" / "2 minutes and 30 seconds"
  const spans: Atom[] = [];
  for (const a of atoms) {
    const prev = spans[spans.length - 1];
    if (prev && a.unit < prev.unit && /^\s*(?:,|and|&)?\s*$/.test(lower.slice(prev.end, a.start))) {
      prev.end = a.end;
      prev.low += a.low;
      prev.high += a.high;
      prev.unit = a.unit;
    } else {
      spans.push({ ...a });
    }
  }

  return spans.map((s) => {
    const perSide = /^\s*(?:per|each|a)\s+side\b/.test(lower.slice(s.end, s.end + 14));
    return {
      start: s.start,
      end: s.end,
      text: text.slice(s.start, s.end),
      lowSec: Math.round(s.low),
      highSec: Math.round(s.high),
      label: perSide ? `${labelFor(lower, s.start)} (side 1 of 2)` : labelFor(lower, s.start),
      perSide: perSide || undefined,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Temperatures
// ---------------------------------------------------------------------------------------------------------------------

const TEMP_RE = /(\d{2,3})\s*(?:°|º|˚)\s*(c|f)\b|(\d{2,3})\s*degrees?\s*(celsius|fahrenheit|c|f)\b/gi;
const toF = (c: number) => Math.round(((c * 9) / 5 + 32) / 5) * 5;
const toC = (f: number) => Math.round((((f - 32) * 5) / 9) / 5) * 5;

/** "350°F (175°C)" -> one spec { c: 175, f: 350 }; a lone "180°C" -> { c: 180, f: 355, approx: true }. */
export function extractTemperatures(text: string): TempSpec[] {
  if (!text) return [];
  const raw: { start: number; end: number; value: number; unit: 'c' | 'f' }[] = [];
  for (const m of text.matchAll(TEMP_RE)) {
    const value = Number(m[1] ?? m[3]);
    const u = (m[2] ?? m[4]).toLowerCase()[0] as 'c' | 'f';
    raw.push({ start: m.index!, end: m.index! + m[0].length, value, unit: u });
  }
  const out: TempSpec[] = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const b = raw[i + 1];
    if (b && b.unit !== a.unit && b.start - a.end <= 6 && /^[\s(/,]*$/.test(text.slice(a.end, b.start))) {
      const c = a.unit === 'c' ? a.value : b.value;
      const f = a.unit === 'f' ? a.value : b.value;
      out.push({ start: a.start, end: b.end + (text[b.end] === ')' ? 1 : 0), text: text.slice(a.start, b.end + (text[b.end] === ')' ? 1 : 0)), c, f, approx: false });
      i++;
    } else {
      out.push({
        start: a.start,
        end: a.end,
        text: text.slice(a.start, a.end),
        c: a.unit === 'c' ? a.value : toC(a.value),
        f: a.unit === 'f' ? a.value : toF(a.value),
        approx: true,
      });
    }
  }
  return out;
}

/** Whole seconds -> "1:05:00" / "12:30" / "0:45". */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/** 90 -> "1 min 30 s", 4500 -> "1 h 15 min". */
export function formatDuration(totalSec: number): string {
  const s = Math.round(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} h`);
  if (m) parts.push(`${m} min`);
  if (sec && !h) parts.push(`${sec} s`);
  return parts.join(' ') || '0 s';
}
