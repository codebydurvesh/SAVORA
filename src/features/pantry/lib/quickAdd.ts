/**
 * Natural-language quick-add: "2 kg rice, 6 eggs, a bunch of spinach, 500ml milk" -> editable rows. PURE (rules only).
 *
 * Pipeline per chunk:  split  ->  extractMeta (opened / frozen / leftover / location / price / expiry hint)
 *                      ->  parseIngredientLine (`@/lib/food`)  ->  canonicalise (unit contract)  ->  predictExpiry
 * Rows the rules cannot resolve are flagged `confidence: 'low'`; the server may send ONLY those to the AI
 * (`needsAi`) and feed the answer back through `rowFromAi`, which runs the same resolver - the deterministic code
 * always has the last word. O(L) in the text length.
 */
import { findFood, normalizeUnit, parseIngredientLine, type FoodItem } from '@/lib/food';
import { DAY_MS, MAX_BATCH, type Loc } from '../data/constants';
import { addDays, dayIndex, dayIndexToDate, endOfDayIST } from './freshness';
import { canonicalise } from './quantity';
import { defaultLocation, predictExpiry } from './shelfLife';
import type { Confidence, ParsedRow } from '../types';

const CUE =
  '(?:\\d|½|¼|¾|⅓|⅔|an?\\b|one\\b|two\\b|three\\b|four\\b|five\\b|six\\b|seven\\b|eight\\b|nine\\b|ten\\b|half\\b|some\\b|couple\\b|few\\b)';
const AND_RE = new RegExp(`\\s+(?:and|&|plus|aur)\\s+(?=${CUE})`, 'i');
const FILLER_RE = /^\s*(?:i\s+)?(?:just\s+)?(?:bought|got|have|add(?:ed)?|buy|purchased|picked up)\s+(?:some\s+)?/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** Split free text into one chunk per item. "and" only splits before a quantity cue ("salt and pepper" stays whole). */
export function splitItems(text: string): string[] {
  const parts = text
    .replace(/[•·▪►]/g, ',')
    .split(/\n|;|\||,(?!\d{3}(?!\d))/)
    .flatMap((p) => p.split(AND_RE))
    .map((p) => p.replace(/^\s*\d+[.)]\s+/, '').trim())
    .filter((p) => p.length > 0);
  return parts.slice(0, MAX_BATCH);
}

export interface Meta {
  opened: boolean;
  frozen: boolean;
  cooked: boolean;
  location?: Loc;
  price?: number;
  expiry?: Date;
  clean: string;
}

function weekdayOffset(todayIdx: number, target: number): number {
  const today = (((todayIdx + 3) % 7) + 7) % 7; // Monday = 0
  const diff = (target - today + 7) % 7;
  return diff === 0 ? 7 : diff;
}

function parseExpiryHint(s: string, now: Date): { date: Date; rest: string } | null {
  const re =
    /\b(?:expires?|expiring|exp|use by|best before|bb|good (?:till|until))\s*(?:on|in|by|:)?\s*(?:(\d{1,3})\s*(days?|d|weeks?|w)\b|(today|tomorrow|tmrw)\b|(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\b|(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b)/i;
  const m = s.match(re);
  if (!m) return null;
  const rest = s.replace(m[0], ' ');
  let date: Date | null = null;
  if (m[1]) date = addDays(now, Number(m[1]) * (/^w/i.test(m[2]) ? 7 : 1));
  else if (m[3]) date = /^tod/i.test(m[3]) ? now : addDays(now, 1);
  else if (m[4] && m[5]) {
    const mon = MONTHS.indexOf(m[5].slice(0, 3).toLowerCase());
    const day = Number(m[4]);
    if (mon >= 0 && day >= 1 && day <= 31) {
      const year = new Date(now.getTime() + 330 * 60_000).getUTCFullYear();
      let cand = new Date(Date.UTC(year, mon, day, 12));
      if (dayIndex(cand) < dayIndex(now)) cand = new Date(Date.UTC(year + 1, mon, day, 12));
      date = cand;
    }
  } else if (m[6]) {
    const target = WEEKDAYS.indexOf(m[6].slice(0, 3).toLowerCase());
    if (target >= 0) date = dayIndexToDate(dayIndex(now) + weekdayOffset(dayIndex(now), target));
  }
  return date ? { date: endOfDayIST(date), rest } : null;
}

/** Pull the structured hints out of a chunk and return the cleaned item text. */
export function extractMeta(chunk: string, now: Date): Meta {
  let s = chunk.replace(FILLER_RE, ' ');
  const meta: Meta = { opened: false, frozen: false, cooked: false, clean: '' };

  const exp = parseExpiryHint(s, now);
  if (exp) {
    meta.expiry = exp.date;
    s = exp.rest;
  }
  const price = s.match(/(?:₹|rs\.?|inr)\s*(\d+(?:\.\d+)?)/i) ?? s.match(/(\d+(?:\.\d+)?)\s*(?:rs\b|rupees?\b|inr\b)/i);
  if (price) {
    meta.price = Number(price[1]);
    s = s.replace(price[0], ' ').replace(/\b(?:for|at|@)\s*$/i, ' ');
  }
  const loc = s.match(/\b(?:in|at|keep|kept)?\s*(?:the |my )?\(?(fridge|refrigerator|freezer|pantry|cupboard)\)?\b/i);
  if (loc) {
    const w = loc[1].toLowerCase();
    meta.location = w === 'freezer' ? 'freezer' : w === 'fridge' || w === 'refrigerator' ? 'fridge' : 'pantry';
    s = s.replace(loc[0], ' ');
  }
  if (/\b(opened|already opened|open pack|half[- ]used)\b/i.test(s)) {
    meta.opened = true;
    s = s.replace(/\b(already opened|open pack|opened|half[- ]used)\b/gi, ' ');
  }
  if (/\bfrozen\b/i.test(s)) {
    meta.frozen = true;
    meta.location ??= 'freezer';
  }
  if (/\b(leftovers?|left[- ]over|cooked)\b/i.test(s)) {
    meta.cooked = true;
    s = s.replace(/\b(leftovers?|left[- ]over)\b/gi, ' ');
  }
  meta.clean = s.replace(/[()]/g, ' ').replace(/\b(please|etc)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return meta;
}

const titleCase = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/(^|[\s-])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
const cleanName = (s: string) => titleCase(s.replace(/[\u0000-\u001f\u007f<>]/g, ' ').slice(0, 60));

interface RowArgs {
  raw: string;
  name: string;
  food: FoodItem | null;
  amount: number | null;
  unit: string | null;
  meta: Pick<Meta, 'opened' | 'cooked' | 'location' | 'price' | 'expiry' | 'frozen'>;
  now: Date;
  idx: number;
  via: 'rules' | 'ai';
  vague?: boolean;
}

function buildRow(a: RowArgs): ParsedRow {
  const { food, meta, now } = a;
  const category = food?.category ?? 'other';
  const canon = canonicalise(a.amount, a.unit, food);
  const location: Loc = meta.location ?? (meta.frozen ? 'freezer' : meta.cooked ? 'fridge' : defaultLocation(food));
  const pred = predictExpiry({ food, category, location, purchasedAt: now, opened: meta.opened, cooked: meta.cooked }, now);
  const expiresAt = meta.expiry ?? pred.expiresAt;
  const shelfLifeDays = Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));

  const warnings: string[] = [];
  let confidence: Confidence = 'high';
  if (!food) {
    confidence = 'low';
    warnings.push('Not in our food list: please check the name and expiry date.');
  } else if (canon.defaulted || a.vague) {
    confidence = 'medium';
    warnings.push('No amount given: assumed 1.');
  } else if (canon.unitGrams == null && canon.unit !== 'pack') {
    confidence = 'medium';
  }
  if (!food && pred.basis === 'default') warnings.push('Expiry is a rough guess.');

  return {
    key: `r${a.idx}`,
    raw: a.raw,
    name: cleanName(a.name) || 'Item',
    foodId: food?.id,
    category,
    quantity: canon.quantity,
    unit: canon.unit,
    unitGrams: canon.unitGrams,
    location,
    opened: meta.opened,
    cooked: meta.cooked,
    price: meta.price,
    expiresAt: expiresAt.toISOString(),
    shelfLifeDays,
    expirySource: meta.expiry ? 'manual' : 'predicted',
    prediction: { confidence: pred.confidence, basis: pred.basis, baseDays: pred.baseDays },
    confidence,
    via: a.via,
    warnings,
  };
}

const LEADING_QTY_RE = new RegExp(`^\\s*[-~]?\\s*${CUE}`, 'i');
const NUM = '\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?';
/** "<name> [-:@] <qty><unit>": masoor dal 2 kg, Amul milk 500ml, rice - 5kg, tomato 1/2 kg. */
const TRAILING_UNIT_RE = new RegExp(`^(.*[a-z)])\\s*[:@=-]?\\s*(${NUM})\\s*([a-z]+)\\.?\\s*$`, 'i');
/** "<name> x 6": eggs x6, bananas x 12 (needs whitespace before the x so "Max 6" is left alone). */
const TRAILING_COUNT_RE = /^(.*[a-z)])\s+[x×]\s*(\d{1,3})\s*$/i;

/**
 * People type quantities AFTER the name ("masoor dal 2 kg"). The ingredient parser only reads a LEADING quantity, so
 * move a trailing "<number><unit>" to the front. Text that already starts with a quantity is returned untouched and the
 * unit must be a real one (normalizeUnit), so names that merely end in a number ("Omega 3 capsules") stay as they are.
 */
export function moveTrailingQuantity(text: string): string {
  const s = text.replace(/[–—−]/g, '-').trim();
  if (LEADING_QTY_RE.test(s)) return text;
  const u = s.match(TRAILING_UNIT_RE);
  if (u && normalizeUnit(u[3])) return `${u[2]} ${u[3]} ${u[1].replace(/[\s:@=-]+$/, '')}`;
  const c = s.match(TRAILING_COUNT_RE);
  if (c) return `${c[2]} ${c[1]}`;
  return text;
}

/** Parse one chunk; null when it contains no recognisable item name. */
export function parseChunk(chunk: string, now: Date, idx: number): ParsedRow | null {
  const meta = extractMeta(chunk, now);
  if (!/[a-z]{2}/i.test(meta.clean)) return null;
  const p = parseIngredientLine(moveTrailingQuantity(meta.clean));
  const name = p.name && /[a-z]{2}/i.test(p.name) ? p.name : meta.clean.replace(/[^a-z\s-]/gi, ' ');
  if (!/[a-z]{2}/i.test(name)) return null;
  const vague = /\b(few|couple|some)\b/i.test(meta.clean);
  const amount = p.amount != null && p.amount > 0 && p.amount < 100_000 ? p.amount : null;
  return buildRow({ raw: chunk.trim(), name, food: p.food, amount, unit: p.unit, meta, now, idx, via: 'rules', vague });
}

export interface QuickAddParse {
  rows: ParsedRow[];
  unparsed: string[];
  needsAi: boolean;
}

/** Whole-text entry point. `unparsed` = chunks with no usable name (shown to the user, never silently dropped). */
export function parseQuickAdd(text: string, now: Date = new Date()): QuickAddParse {
  const chunks = splitItems(text);
  const rows: ParsedRow[] = [];
  const unparsed: string[] = [];
  chunks.forEach((c, i) => {
    const row = parseChunk(c, now, i);
    if (row) rows.push(row);
    else unparsed.push(c);
  });
  const needsAi =
    rows.some((r) => r.confidence === 'low') ||
    (text.length > 200 && !/[,;\n]/.test(text)) ||
    (rows.length === 0 && text.trim().length > 0);
  return { rows, unparsed, needsAi };
}

export interface AiItem {
  name: string;
  quantity: number;
  unit?: 'g' | 'kg' | 'ml' | 'l' | 'piece' | 'bunch' | 'pack' | 'dozen';
  location?: Loc;
  opened?: boolean;
  daysUntilExpiry?: number;
}

/** Turn one AI-extracted item into a row through the SAME resolver as the rules path. */
export function rowFromAi(item: AiItem, now: Date, idx: number): ParsedRow {
  const name = item.name.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const food = findFood(name);
  const expiry = item.daysUntilExpiry != null ? endOfDayIST(addDays(now, item.daysUntilExpiry)) : undefined;
  return buildRow({
    raw: name,
    name,
    food,
    amount: item.quantity,
    unit: item.unit ?? null,
    meta: { opened: !!item.opened, cooked: false, frozen: item.location === 'freezer', location: item.location, expiry },
    now,
    idx,
    via: 'ai',
  });
}
