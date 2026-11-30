/**
 * Quantity + ingredient-line parsing.
 *
 * ## parseQuantity("1 1/2 cups") -> { amount: 1.5, unit: 'cup' }
 * A small hand-written scanner (no giant regex) that reads, left to right:
 *   1. a NUMBER: integer, decimal, thousands ("1,000"), fraction ("1/2"), mixed number ("1 1/2"), unicode
 *      fraction ("½", "1¾"), a RANGE ("2-3", "2 to 3", "2 or 3" -> midpoint 2.5) or a number WORD
 *      ("one", "half", "a couple of", "a" -> 1, "half a dozen" -> 6);
 *   2. an optional MULTIPLIER ("2 x 400g" -> 800 g, "2x400g");
 *   3. size words ("large", "medium", "small") and heap words ("heaped", "scant", "level") which are skipped;
 *   4. a parenthesised pack size ("1 (400g) can", "2 cans (400 g each)") which multiplies the amount;
 *   5. a UNIT (anything `normalizeUnit` knows, including the two-word "fl oz"), then an optional "of";
 *   6. a container word ("can", "tin", "jar", "packet") after a weight/volume unit ("400g can") is dropped.
 * Everything that is left ("chopped", "freshly ground", "melted") is returned as `rest` and ends up in
 * `ParsedIngredient.preparation`. Vague quantities ("to taste", "for topping", "as needed", "optional") give
 * { amount: null, unit: null }. "a pinch" / "a handful" give 1 pinch / 1 handful.
 *
 * ## parseIngredientLine("2 cups chopped onions") / parseRecipeIngredient("Onions", "2 cups chopped")
 * Both end in the same builder: take the quantity, clean the name (drop parentheses, trailing "to taste",
 * comma tails like ", finely chopped"), split preparation words off the name, resolve the FOOD with
 * `findFood` (using the un-stripped text so aliases such as "chopped tomatoes" still win), swap in the
 * `*_cooked` catalogue sibling for "1 cup cooked quinoa" / "1 can drained chickpeas", and finally compute
 * GRAMS with `toGrams` (size words scale piece weights: small 0.75x, large 1.25x). Nothing here ever throws.
 */
import { getFoodById } from './catalog';
import { findFood } from './lookup';
import { normalizeUnit, SIZE_FACTORS, toGrams, unitKind } from './units';
import type { CanonicalUnit } from './units';
import type { FoodItem, ParsedIngredient } from './types';

// ------------------------------------------------------------------------------------------------
// Number reading
// ------------------------------------------------------------------------------------------------

const UNICODE_FRACTIONS: Record<string, string> = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5',
  '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8',
  '⅞': '7/8',
};
const FRACTION_CHARS = Object.keys(UNICODE_FRACTIONS).join('');

function preprocess(input: string): string {
  return input
    .replace(new RegExp(`(\\d)\\s*([${FRACTION_CHARS}])`, 'g'), '$1 $2')
    .replace(new RegExp(`[${FRACTION_CHARS}]`, 'g'), (m) => ` ${UNICODE_FRACTIONS[m]} `)
    .replace(/[⁄∕]/g, '/')
    .replace(/[–—−]/g, '-')
    .replace(/×/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d*\.\d+|\d+)`;
const RANGE_RE = new RegExp(`^(${NUM})\\s*(?:-|to|or)\\s*(${NUM})(?![\\d/.])`, 'i');
const NUM_RE = new RegExp(`^(${NUM})`);
const MULT_RE = new RegExp(`^\\s*x\\s*(${NUM})`, 'i');
const PAREN_RE = new RegExp(`^\\(\\s*(${NUM})\\s*-?\\s*([a-zA-Z. ]+?)\\s*(?:each|net|drained)?\\s*\\)\\s*`, 'i');

function toNumber(s: string): number {
  const t = s.trim().replace(/,/g, '');
  let m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3] || 1);
  m = t.match(/^(\d+)\/(\d+)$/);
  if (m) return Number(m[2]) === 0 ? NaN : Number(m[1]) / Number(m[2]);
  return parseFloat(t);
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  half: 0.5, quarter: 0.25, couple: 2, few: 3,
};
const WORD_RE = /^(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|couple|few)\b/i;
const SIZE_RE = /^(extra[- ]large|jumbo|large|big|medium|small)\b\.?\s*/i;
const HEAP_RE = /^(heaped|heaping|heaped|level|scant|rounded|generous|packed|approx(?:imately)?\.?|about|around|roughly)\s+/i;
const CONTAINER_RE = /^(cans?|tins?|jars?|packets?|packs?|pkts?|bottles?|boxes|box|bags?|cartons?|sachets?)\b\.?\s*/i;
const VAGUE_RE =
  /\b(to taste|as needed|as required|as desired|for (the )?(topping|garnish|garnishing|serving|dusting|drizzling|frying|decoration|sprinkling|greasing)|optional|a little|a bit|some|q\.?s\.?|adjust)\b/i;
const BARE_UNITS = new Set<string>(['pinch', 'dash', 'handful', 'bunch', 'sprig']);

type Size = keyof typeof SIZE_FACTORS;

export interface QuantityDetail {
  amount: number | null;
  unit: CanonicalUnit | null;
  size: Size | null;
  /** Text left after the quantity (preparation words, name fragments). */
  rest: string;
  /** "to taste" / "for topping" style quantity - no usable amount. */
  vague: boolean;
  /** Original [low, high] when the quantity was a range (amount is the midpoint). */
  range?: [number, number];
  /** The quantity mentioned a can / tin ("1 can", "400g can", "1 (400g) can"). */
  hadCan?: boolean;
}

function sizeOf(word: string): Size {
  const w = word.toLowerCase();
  if (w === 'small') return 'small';
  if (w === 'medium') return 'medium';
  return 'large';
}

/** Full quantity scanner; `parseQuantity` is the public, trimmed-down view of it. */
export function parseQuantityDetail(q: string): QuantityDetail {
  const out: QuantityDetail = { amount: null, unit: null, size: null, rest: '', vague: false };
  if (typeof q !== 'string' && typeof q !== 'number') return out;
  let s = preprocess(String(q));
  if (!s) return out;
  out.vague = VAGUE_RE.test(s);
  s = s.replace(/^(about|approx\.?|approximately|around|roughly|~)\s*/i, '');

  // --- 1. leading number -------------------------------------------------------------------
  let amount: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(RANGE_RE))) {
    const lo = toNumber(m[1]);
    const hi = toNumber(m[2]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      amount = (lo + hi) / 2;
      out.range = [Math.min(lo, hi), Math.max(lo, hi)];
      s = s.slice(m[0].length);
    }
  }
  if (amount === null && (m = s.match(NUM_RE))) {
    const v = toNumber(m[1]);
    if (Number.isFinite(v)) {
      amount = v;
      s = s.slice(m[0].length);
    }
  }
  if (amount === null) {
    // number words: "half a dozen", "a couple of", "a pinch", "one"
    let w: RegExpMatchArray | null;
    if ((w = s.match(/^half\s+(an?\s+)?dozen\b/i))) {
      amount = 6;
      s = s.slice(w[0].length);
    } else if ((w = s.match(/^an?\s+(couple|few)\b/i))) {
      amount = WORD_NUMBERS[w[1].toLowerCase()];
      s = s.slice(w[0].length).replace(/^\s*of\b/i, '');
    } else if ((w = s.match(WORD_RE))) {
      amount = WORD_NUMBERS[w[1].toLowerCase()];
      s = s.slice(w[0].length);
      if (amount === 0.5 || amount === 0.25 || amount === 2) s = s.replace(/^\s*(an?|of)\s+/i, ' ');
    } else if ((w = s.match(/^an?\s+(\S+)/i))) {
      const next = w[1].replace(/[^a-zA-Z]/g, '');
      if (normalizeUnit(next) || SIZE_RE.test(next)) {
        amount = 1;
        s = s.slice(s.search(/\s/) + 1);
      }
    }
  }
  s = s.trim();

  // --- 2. multiplier "2 x 400g" ---------------------------------------------------------------
  if (amount !== null && (m = s.match(MULT_RE))) {
    const k = toNumber(m[1]);
    if (Number.isFinite(k)) {
      amount *= k;
      s = s.slice(m[0].length).trim();
    }
  }

  // --- 3. heap words + size ----------------------------------------------------------------------
  for (let guard = 0; guard < 4; guard++) {
    if ((m = s.match(HEAP_RE))) {
      s = s.slice(m[0].length);
      continue;
    }
    if ((m = s.match(SIZE_RE))) {
      out.size = sizeOf(m[1]);
      s = s.slice(m[0].length);
      continue;
    }
    break;
  }

  // --- 4/5. pack size in parentheses, unit ------------------------------------------------------------
  const applyParen = (): boolean => {
    const p = s.match(PAREN_RE);
    if (!p || amount === null) return false;
    const u = normalizeUnit(p[2]);
    const k = toNumber(p[1]);
    if (!u || !Number.isFinite(k) || (unitKind(u) !== 'weight' && unitKind(u) !== 'volume')) return false;
    amount *= k;
    out.unit = u;
    s = s.slice(p[0].length);
    return true;
  };
  const unitFromParen = applyParen();

  if (!unitFromParen) {
    let u: CanonicalUnit | null = null;
    const two = s.match(/^(fl\.?\s*oz\.?|fluid\s+ounces?)(?=\s|$|[,;)])/i);
    if (two) {
      u = 'fl_oz';
      s = s.slice(two[0].length);
    } else {
      const one = s.match(/^([a-zA-Z]+)\.?(?=\s|$|[,;)\d(])/);
      if (one) {
        const cand = normalizeUnit(one[1]);
        // Bare units without a number ("pinch of salt") are only trusted for a few measure-like words.
        if (cand && (amount !== null || BARE_UNITS.has(cand))) {
          u = cand;
          s = s.slice(one[0].length);
          if (amount === null) amount = 1;
        }
      }
    }
    if (u) out.unit = u;
    if (u === 'can') out.hadCan = true;
    s = s.replace(/^\s*of\b\s*/i, '').trim();
    // "2 cans (400g each)": pack size AFTER the unit
    if (u && amount !== null) {
      applyParen();
      s = s.trim();
    }
  }
  s = s.replace(/^\s*of\b\s*/i, '').trim();

  // --- 6. container word after a measured amount: "400g can", "400ml tin" --------------------------
  if (out.unit && (unitKind(out.unit) === 'weight' || unitKind(out.unit) === 'volume') && (m = s.match(CONTAINER_RE))) {
    if (/^(can|tin)/i.test(m[1])) out.hadCan = true;
    s = s.slice(m[0].length);
  }

  out.amount = amount !== null && Number.isFinite(amount) ? Math.round(amount * 10000) / 10000 : null;
  if (out.amount === null) {
    out.unit = null;
    out.range = undefined;
  }
  out.rest = s.replace(/^[,;:\s]+/, '').trim();
  return out;
}

/** True for "to taste" / "for topping" style text that carries no usable amount. */
export function isVagueQuantity(text: string): boolean {
  return typeof text === 'string' && VAGUE_RE.test(text);
}

/** Parse a free-text quantity ("1 1/2 cups", "200g", "2-3", "a pinch", "½ tsp"). Never throws. */
export function parseQuantity(q: string): { amount: number | null; unit: string | null } {
  try {
    const d = parseQuantityDetail(q);
    return { amount: d.amount, unit: d.unit };
  } catch {
    return { amount: null, unit: null };
  }
}

// ------------------------------------------------------------------------------------------------
// Ingredient builder
// ------------------------------------------------------------------------------------------------

/** Words that describe what was done to the ingredient (go to `preparation`, not the name). */
const PREP_WORDS = new Set([
  'chopped', 'diced', 'minced', 'sliced', 'grated', 'shredded', 'crushed', 'melted', 'softened', 'beaten', 'mashed', 'peeled',
  'cubed', 'finely', 'roughly', 'thinly', 'thickly', 'coarsely', 'cooked', 'boiled', 'drained', 'rinsed', 'toasted', 'roasted',
  'halved', 'quartered', 'torn', 'trimmed', 'divided', 'sifted', 'washed', 'deseeded', 'seeded', 'julienned', 'frozen', 'thawed',
  'blanched', 'steamed', 'fried', 'whisked', 'packed', 'pitted', 'cored', 'deveined', 'shelled', 'skinned', 'soaked',
]);
const PREP_PHRASES = /\b(freshly ground|finely ground|coarsely ground|at room temperature|room temperature|cut into [^,]*|plus more[^,]*)\b/gi;

function splitPreparation(text: string): { name: string; prep: string[] } {
  const prep: string[] = [];
  let t = text.replace(PREP_PHRASES, (m) => {
    prep.push(m.trim().toLowerCase());
    return ' ';
  });
  const kept: string[] = [];
  for (const word of t.split(/\s+/).filter(Boolean)) {
    const lw = word.toLowerCase().replace(/[^a-z-]/g, '');
    if (PREP_WORDS.has(lw)) prep.push(lw);
    else kept.push(word);
  }
  t = kept.join(' ');
  return { name: t, prep };
}

function cleanNameText(raw: string): { lookup: string; tail: string } {
  let t = raw.replace(/\([^)]*\)/g, ' ');
  t = t.replace(/\b(may contain|traces? of|processed in|manufactured in|made in a facility)\b.*$/i, ' ');
  t = t.replace(/\b(to taste|as needed|as required|optional)\b/gi, ' ');
  t = t.replace(/\bfor (the )?(topping|garnish|garnishing|serving|dusting|drizzling|frying|decoration)\b/gi, ' ');
  const comma = t.indexOf(',');
  let tail = '';
  if (comma >= 0) {
    tail = t.slice(comma + 1);
    t = t.slice(0, comma);
  }
  t = t.replace(/^\s*of\s+/i, '').replace(/\s+/g, ' ').trim();
  return { lookup: t, tail: tail.trim() };
}

function cookedVariant(food: FoodItem | null, prep: string[], unit: string | null): FoodItem | null {
  if (!food || food.id.endsWith('_cooked')) return food;
  const wantsCooked =
    prep.some((p) => p === 'cooked' || p === 'boiled' || p === 'steamed') ||
    (unit === 'can' && food.category === 'legume');
  if (!wantsCooked) return food;
  return getFoodById(`${food.id}_cooked`) ?? food;
}

function build(raw: string, d: QuantityDetail, nameText: string): ParsedIngredient {
  const { lookup, tail } = cleanNameText(nameText);
  const nameSplit = splitPreparation(lookup);
  const prepAll = [...nameSplit.prep];

  // preparation hints from the quantity remainder / comma tail ("4 tbsp melted", ", finely chopped")
  for (const extra of [d.rest, tail]) {
    if (!extra) continue;
    const sp = splitPreparation(extra.replace(/\([^)]*\)/g, ' '));
    prepAll.push(...sp.prep);
    // unrecognised leftover words in the tail (e.g. "mixed colors") are intentionally ignored
  }

  // size words can sit in the name ("Large eggs" + quantity "2")
  let size = d.size;
  const sz = nameSplit.name.match(/^(extra[- ]large|jumbo|large|big|medium|small)\s+/i);
  let displayName = nameSplit.name;
  if (sz) {
    if (!size) size = sizeOf(sz[1]);
    displayName = displayName.slice(sz[0].length);
  }
  displayName = displayName.replace(/\s+/g, ' ').trim();

  let food = findFood(lookup) ?? (displayName ? findFood(displayName) : null);
  // The remainder of the quantity can carry the real name when the name field is generic.
  if (!food && !lookup && d.rest) food = findFood(d.rest);
  food = cookedVariant(food, prepAll, d.hadCan ? 'can' : d.unit);

  let grams: number | null = null;
  if (d.amount !== null) {
    grams = toGrams(d.amount, d.unit, food);
    if (grams !== null && (d.unit === null || d.unit === 'piece') && size && size !== 'medium') {
      grams = Math.round(grams * SIZE_FACTORS[size] * 100) / 100;
    }
    // "400g can chickpeas": the label weight includes the liquid; ~60% is the drained legume.
    if (grams !== null && d.hadCan && d.unit && d.unit !== 'can' && food?.category === 'legume') {
      grams = Math.round(grams * 0.6 * 100) / 100;
    }
  }

  const parsed: ParsedIngredient = {
    raw,
    name: displayName || lookup || raw,
    amount: d.amount,
    unit: d.unit,
    grams,
    food,
  };
  const prep = [...new Set(prepAll)];
  if (prep.length) parsed.preparation = prep.join(', ');
  return parsed;
}

/** Parse a whole ingredient line: "2 cups chopped onions", "½ tsp turmeric", "Salt to taste". Never throws. */
export function parseIngredientLine(line: string): ParsedIngredient {
  const raw = typeof line === 'string' ? line.trim() : String(line ?? '').trim();
  try {
    const s = preprocess(raw).replace(/^[-*•·▪►]+\s+/, '');
    const d = parseQuantityDetail(s);
    return build(raw, d, d.rest);
  } catch {
    return { raw, name: raw, amount: null, unit: null, grams: null, food: null };
  }
}

/** Parse the `Recipe.ingredients[]` shape `{ name, quantity }`. Never throws. */
export function parseRecipeIngredient(name: string, quantity: string): ParsedIngredient {
  const n = typeof name === 'string' ? name : String(name ?? '');
  const q = typeof quantity === 'string' ? quantity : quantity == null ? '' : String(quantity);
  const raw = `${q} ${n}`.trim();
  try {
    const d = parseQuantityDetail(q);
    // Dirty data: "2 eggs" typed into the name with an empty quantity.
    if (d.amount === null && !d.vague && /^\s*(\d|½|¼|¾)/.test(n)) {
      const line = parseIngredientLine(n);
      return { ...line, raw };
    }
    return build(raw, d, n);
  } catch {
    return { raw, name: n || raw, amount: null, unit: null, grams: null, food: null };
  }
}

// ------------------------------------------------------------------------------------------------
// Formatting / scaling helpers (handy for "scale this recipe to 6 servings")
// ------------------------------------------------------------------------------------------------

/** 1.5 -> "1 1/2", 0.333 -> "1/3", 12.4 -> "12.4", 150 -> "150". Rounds to the nearest 1/8 (or 1/3) below 10. */
export function formatAmount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 10) / 10);
  const FR: [number, string][] = [
    [0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'],
    [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, ''],
  ];
  const whole = Math.floor(n);
  const frac = n - whole;
  let best = FR[0];
  for (const f of FR) if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f;
  if (best[0] === 1) return String(whole + 1);
  if (best[0] === 0) return whole === 0 ? String(Math.round(n * 100) / 100) : String(whole);
  return `${whole > 0 ? whole + ' ' : ''}${best[1]}`;
}

/** Scale the numeric part of a quantity string: scaleQuantity("1 1/2 cups", 2) -> "3 cups". Unparseable text is returned unchanged. */
export function scaleQuantity(quantity: string, factor: number): string {
  if (typeof quantity !== 'string' || !Number.isFinite(factor) || factor < 0) return quantity;
  const d = parseQuantityDetail(quantity);
  if (d.amount === null) return quantity;
  const pre = preprocess(quantity);
  if (d.range) {
    const tail = pre.replace(RANGE_RE, '').trim();
    return `${formatAmount(d.range[0] * factor)}-${formatAmount(d.range[1] * factor)} ${tail}`.trim();
  }
  const lead = pre.match(NUM_RE);
  const scaled = formatAmount(d.amount * factor);
  if (lead && !MULT_RE.test(pre.slice(lead[0].length))) return `${scaled}${pre.slice(lead[0].length)}`;
  return `${scaled}${d.unit ? ' ' + d.unit : ''}${d.rest ? ' ' + d.rest : ''}`.trim();
}
