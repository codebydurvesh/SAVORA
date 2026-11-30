/**
 * Quantity scaling and speech helpers (in-house so cook mode does not depend on the quirks of the generic food parser).
 *
 *   scaleQuantityText("1 1/2 cups", 2)   -> { text: "3 cups", scaled: true }
 *   scaleQuantityText("3 tsp", 2)        -> { text: "2 tbsp", scaled: true }   (factor 1 is the identity: nothing is rewritten)
 *   scaleQuantityText("400ml can", 2)    -> { text: "2 × 400ml can", scaled: true }
 *   scaleQuantityText("to taste", 3)     -> { text: "to taste", scaled: false }
 *
 * O(len) per call.
 */

const FRACTION_CHARS: Record<string, string> = {
  '1/8': '⅛', '1/4': '¼', '1/3': '⅓', '3/8': '⅜', '1/2': '½', '5/8': '⅝', '2/3': '⅔', '3/4': '¾', '7/8': '⅞',
};
const FRACTION_VALUES: [number, string][] = [
  [0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, ''],
];
const UNICODE_VALUES: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };

const NUM_SRC = String.raw`(?:\d+\s+\d\/\d|\d+(?:\.\d+)?\s?[½¼¾⅓⅔⅛⅜⅝⅞]|\d\/\d|\d+(?:\.\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞])`;
const LEAD_RE = new RegExp(String.raw`^(\s*)(${NUM_SRC})(?:\s*(?:-|–|to)\s*(${NUM_SRC}))?`);
const UNIT_RE = /^(\s*)(tsp|teaspoons?|tbsp|tablespoons?|cups?|kg|kilograms?|grams?|g|ml|millilit(?:er|re)s?|litres?|liters?|l|oz|ounces?|lbs?|pounds?)\b/i;
const PACK_RE = /^\s*(?:x\s*)?(?:[a-z-]+\s+)?(can|tin|jar|packet|pack|bottle|sachet|carton|box)s?\b/i;

/** "1 1/2" | "1/2" | "½" | "1½" | "2.5" -> number. */
export function parseNumberToken(raw: string): number {
  const s = raw.trim();
  let m = s.match(/^(\d+)\s+(\d)\/(\d)$/);
  if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
  m = s.match(/^(\d+(?:\.\d+)?)\s?([½¼¾⅓⅔⅛⅜⅝⅞])$/);
  if (m) return Number(m[1]) + UNICODE_VALUES[m[2]];
  m = s.match(/^(\d)\/(\d)$/);
  if (m) return Number(m[1]) / Number(m[2]);
  if (s in UNICODE_VALUES) return UNICODE_VALUES[s];
  return Number(s);
}

/** 1.5 -> "1½", 0.333 -> "⅓", 12.4 -> "12", 150 -> "150". `half` snaps to the nearest 0.5 (countable items). */
export function formatNumber(n: number, opts: { half?: boolean; metric?: boolean } = {}): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (opts.metric) {
    if (n >= 50) return String(Math.round(n / 5) * 5);
    if (n >= 10) return String(Math.round(n));
  }
  if (n >= 100) return String(Math.round(n));
  if (n >= 10) return String(Math.round(n * 2) / 2).replace(/\.5$/, '½');
  if (opts.half) {
    const r = Math.round(n * 2) / 2;
    const whole = Math.floor(r);
    return r - whole === 0.5 ? `${whole > 0 ? whole : ''}½` : String(whole);
  }
  const whole = Math.floor(n);
  const frac = n - whole;
  let best = FRACTION_VALUES[0];
  for (const f of FRACTION_VALUES) if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f;
  if (best[0] === 1) return String(whole + 1);
  if (best[0] === 0) return whole === 0 ? String(Math.round(n * 100) / 100) : String(whole);
  return `${whole > 0 ? whole : ''}${FRACTION_CHARS[best[1]]}`;
}

type UnitKind = 'tsp' | 'tbsp' | 'cup' | 'g' | 'kg' | 'ml' | 'l' | 'other';
function unitKind(u: string): UnitKind {
  const s = u.toLowerCase();
  if (/^tsp|^teaspoon/.test(s)) return 'tsp';
  if (/^tbsp|^tablespoon/.test(s)) return 'tbsp';
  if (/^cup/.test(s)) return 'cup';
  if (s === 'g' || /^gram/.test(s)) return 'g';
  if (s === 'kg' || /^kilogram/.test(s)) return 'kg';
  if (s === 'ml' || /^millilit/.test(s)) return 'ml';
  if (s === 'l' || /^lit/.test(s)) return 'l';
  return 'other';
}

/** Re-express a scaled amount in a friendlier unit (3 tsp -> 1 tbsp, 1200 g -> 1.2 kg, 1/2 tbsp -> 1 1/2 tsp). */
function promote(v: number, unit: string): { v: number; unit: string } {
  switch (unitKind(unit)) {
    case 'tsp': return v >= 3 ? { v: v / 3, unit: 'tbsp' } : { v, unit };
    case 'tbsp':
      if (v >= 4) return { v: v / 16, unit: 'cup' };
      if (v < 1) return { v: v * 3, unit: 'tsp' };
      return { v, unit };
    case 'cup': return v < 0.25 ? { v: v * 16, unit: 'tbsp' } : { v, unit };
    case 'g': return v >= 1000 ? { v: v / 1000, unit: 'kg' } : { v, unit };
    case 'ml': return v >= 1000 ? { v: v / 1000, unit: 'l' } : { v, unit };
    default: return { v, unit };
  }
}

export interface ScaledQuantity {
  text: string;
  scaled: boolean;
}

/** Scale the leading number (or range) of a free-text quantity; everything after it is preserved. */
export function scaleQuantityText(quantity: string, factor: number): ScaledQuantity {
  const q = typeof quantity === 'string' ? quantity : '';
  if (!q || !Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-9) return { text: q, scaled: false };
  const lead = q.match(LEAD_RE);
  if (!lead) return { text: q, scaled: false };

  const lo = parseNumberToken(lead[2]);
  const hi = lead[3] ? parseNumberToken(lead[3]) : null;
  if (!(lo > 0)) return { text: q, scaled: false };

  const afterNum = q.slice(lead[0].length);
  const unitMatch = afterNum.match(UNIT_RE);
  const unit = unitMatch ? unitMatch[2] : '';
  const gap = unitMatch ? unitMatch[1] : '';
  const afterUnit = unitMatch ? afterNum.slice(unitMatch[0].length) : afterNum;

  // "400ml can": count the packs instead of scaling the pack size
  if (unit && hi === null && PACK_RE.test(afterUnit)) {
    return { text: `${formatNumber(factor, { half: true })} × ${q.trim()}`, scaled: true };
  }

  const first = unit ? promote(lo * factor, unit) : { v: lo * factor, unit: '' };
  const kind = unit ? unitKind(first.unit) : 'other';
  const metric = kind === 'g' || kind === 'ml';
  const fmt = (v: number) => formatNumber(v, { metric, half: !unit });
  let numText = fmt(first.v);
  if (hi !== null) {
    // same unit conversion for the upper bound
    const ratio = first.v / (lo * factor);
    numText = `${numText}-${fmt(hi * factor * ratio)}`;
  }
  let unitText = '';
  if (unit) {
    unitText = first.unit === unit ? unit : first.unit;
    if (kind === 'cup') unitText = first.v > 1 ? 'cups' : 'cup';
    unitText = gap + unitText;
  }
  return { text: `${numText}${unitText}${afterUnit}`, scaled: true };
}

/** Expand abbreviations so speechSynthesis reads them naturally ("350°F, 2 tbsp, 200g" -> "350 degrees Fahrenheit, 2 tablespoons, 200 grams"). */
export function toSpeakable(text: string): string {
  return text
    .replace(/\*\*|__|`/g, '')
    .replace(/(\d)\s*(?:°|º|˚)\s*F\b/g, '$1 degrees Fahrenheit')
    .replace(/(\d)\s*(?:°|º|˚)\s*C\b/g, '$1 degrees Celsius')
    .replace(/(\d)\s*(?:°|º|˚)/g, '$1 degrees')
    .replace(/(\d)\s*tbsp\b/gi, '$1 tablespoons')
    .replace(/(\d)\s*tsp\b/gi, '$1 teaspoons')
    .replace(/(\d)\s*kg\b/gi, '$1 kilograms')
    .replace(/(\d)\s*ml\b/gi, '$1 millilitres')
    .replace(/(\d)\s*g\b/gi, '$1 grams')
    .replace(/½/g, ' and a half')
    .replace(/¼/g, ' and a quarter')
    .replace(/¾/g, ' and three quarters')
    .replace(/(\d)\/(\d)/g, '$1 over $2')
    .replace(/\s*[-•]\s+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}
