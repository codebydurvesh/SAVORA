/**
 * Unit vocabulary + conversion to grams.
 *
 * ## Canonical units
 * `normalizeUnit()` maps every spelling found in recipes ("Tbsp.", "tablespoons", "gms", "ltrs", "fl oz",
 * "pcs", "nos", "packets" ...) onto ONE of the strings in {@link CANONICAL_UNITS}. Everything downstream
 * (ParsedIngredient.unit, shopping lists, pantry) uses only those strings.
 *
 * ## How `toGrams` works (in priority order)
 *  1. Weight units (g, kg, mg, oz, lb) convert directly.
 *  2. Volume units (ml, l, tsp, tbsp, cup, fl_oz, pint, quart, gallon):
 *       a. the food's own `gramsPerUnit[unit]` for tsp/tbsp/cup if present (a cup of flour weighs 125 g,
 *          not 240 g - this is why a plain density is not enough),
 *       b. otherwise derive it from another measured volume (cup = 16 tbsp = 48 tsp),
 *       c. otherwise use `densityGPerMl` (default 1.0, i.e. water, which is right for most liquids).
 *     Metric measures use the cooking standard: 1 tsp = 5 ml, 1 tbsp = 15 ml, 1 cup = 240 ml.
 *  3. Count-like units (piece, clove, slice, pinch, bunch ...) use the food's `gramsPerUnit`, falling back to
 *     a sensible global default where one exists (a pinch is ~0.3 g, a can is ~400 g - or 240 g drained for
 *     legumes, a stick of butter is 113 g ...). When neither exists the result is `null` and the caller treats
 *     the ingredient as "weight unknown" (it lowers nutrition `coverage`).
 *  A `null` unit means "count of whole items" and is treated as `piece`.
 */
import type { FoodItem } from './types';

/** The complete vocabulary `normalizeUnit` can return. */
export const CANONICAL_UNITS = [
  'g',
  'kg',
  'mg',
  'oz',
  'lb',
  'ml',
  'l',
  'tsp',
  'tbsp',
  'cup',
  'fl_oz',
  'pint',
  'quart',
  'gallon',
  'piece',
  'clove',
  'slice',
  'pinch',
  'dash',
  'bunch',
  'pack',
  'can',
  'stick',
  'head',
  'sprig',
  'handful',
  'stalk',
  'loaf',
  'dozen',
  'inch',
] as const;
export type CanonicalUnit = (typeof CANONICAL_UNITS)[number];

export type UnitKind = 'weight' | 'volume' | 'count';

const WEIGHT_G: Partial<Record<CanonicalUnit, number>> = { g: 1, kg: 1000, mg: 0.001, oz: 28.3495, lb: 453.592 };
/** Millilitres per unit (metric cooking standard: US cup is 236.6 ml but Indian/metric recipes use 240 ml). */
const VOLUME_ML: Partial<Record<CanonicalUnit, number>> = {
  ml: 1,
  l: 1000,
  tsp: 5,
  tbsp: 15,
  cup: 240,
  fl_oz: 29.5735,
  pint: 473.176,
  quart: 946.353,
  gallon: 3785.41,
};

export function unitKind(u: string | null | undefined): UnitKind | null {
  const c = u ? normalizeUnit(u) : null;
  if (!c) return null;
  if (c in WEIGHT_G) return 'weight';
  if (c in VOLUME_ML) return 'volume';
  return 'count';
}
export const isWeightUnit = (u: string | null | undefined): boolean => unitKind(u) === 'weight';
export const isVolumeUnit = (u: string | null | undefined): boolean => unitKind(u) === 'volume';

const ALIASES: Record<CanonicalUnit, string[]> = {
  g: ['g', 'gm', 'gms', 'gr', 'grs', 'gram', 'grams', 'gramme', 'grammes'],
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'kilogramme', 'kilogrammes'],
  mg: ['mg', 'mgs', 'milligram', 'milligrams'],
  oz: ['oz', 'ozs', 'ounce', 'ounces'],
  lb: ['lb', 'lbs', 'pound', 'pounds'],
  ml: ['ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres', 'cc'],
  l: ['l', 'lt', 'ltr', 'ltrs', 'liter', 'liters', 'litre', 'litres'],
  tsp: ['tsp', 'tsps', 'teaspoon', 'teaspoons', 'tspn', 'teasp'],
  tbsp: ['tbsp', 'tbsps', 'tbs', 'tbl', 'tblsp', 'tablespoon', 'tablespoons', 'tbspn', 'tablesp'],
  cup: ['cup', 'cups'],
  fl_oz: ['floz', 'fl oz', 'fluid ounce', 'fluid ounces', 'fl_oz'],
  pint: ['pint', 'pints', 'pt'],
  quart: ['quart', 'quarts', 'qt'],
  gallon: ['gallon', 'gallons', 'gal'],
  piece: ['piece', 'pieces', 'pc', 'pcs', 'no', 'nos', 'whole', 'each', 'ea', 'unit', 'units', 'item', 'items', 'count'],
  clove: ['clove', 'cloves'],
  slice: ['slice', 'slices'],
  pinch: ['pinch', 'pinches'],
  dash: ['dash', 'dashes', 'splash', 'splashes', 'drizzle'],
  bunch: ['bunch', 'bunches', 'bundle', 'bundles', 'gaddi'],
  pack: ['pack', 'packs', 'packet', 'packets', 'package', 'packages', 'pkt', 'pkts', 'sachet', 'sachets', 'jar', 'jars', 'bottle', 'bottles', 'box', 'boxes', 'bag', 'bags', 'carton', 'cartons'],
  can: ['can', 'cans', 'tin', 'tins'],
  stick: ['stick', 'sticks'],
  head: ['head', 'heads'],
  sprig: ['sprig', 'sprigs'],
  handful: ['handful', 'handfuls'],
  stalk: ['stalk', 'stalks', 'stem', 'stems', 'rib', 'ribs'],
  loaf: ['loaf', 'loaves'],
  dozen: ['dozen', 'doz', 'dozens'],
  inch: ['inch', 'inches'],
};

const UNIT_LOOKUP: Map<string, CanonicalUnit> = new Map();
for (const [canon, list] of Object.entries(ALIASES) as [CanonicalUnit, string[]][]) {
  for (const a of list) UNIT_LOOKUP.set(a, canon);
}

/**
 * Map any spelling of a unit to its canonical form, or `null` if it is not a known unit.
 * Case-insensitive; trailing dots are ignored ("tbsp." -> "tbsp"); "fl oz" / "fl. oz" -> "fl_oz".
 */
export function normalizeUnit(u: string): CanonicalUnit | null {
  if (typeof u !== 'string') return null;
  const s = u.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const direct = UNIT_LOOKUP.get(s) ?? UNIT_LOOKUP.get(s.replace(/ /g, ''));
  if (direct) return direct;
  // Last-resort plural strip ("teaspoonfuls" is rare; "cupfuls" etc.) - only for words of 4+ letters.
  if (s.length > 3 && s.endsWith('s')) return UNIT_LOOKUP.get(s.slice(0, -1)) ?? null;
  return null;
}

/** Fallback grams for count-like units when the food has no entry of its own. */
const DEFAULT_COUNT_GRAMS: Partial<Record<CanonicalUnit, number>> = {
  slice: 20,
  pinch: 0.3,
  dash: 0.6,
  bunch: 100,
  handful: 30,
  sprig: 2,
  stick: 113,
  loaf: 400,
  pack: 200,
};

/** Piece-size multipliers for the words "small" / "medium" / "large" (catalog piece weights are "medium"). */
export const SIZE_FACTORS = { small: 0.75, medium: 1, large: 1.25 } as const;

const round2 = (x: number) => Math.round(x * 100) / 100;

function tspTbspCupGrams(food: FoodItem | null | undefined): { tsp?: number; tbsp?: number; cup?: number } {
  const g = food?.gramsPerUnit;
  if (!g) return {};
  const out: { tsp?: number; tbsp?: number; cup?: number } = {};
  // Derive the missing ones from any one that exists: cup = 16 tbsp = 48 tsp.
  const base = g.cup != null ? g.cup / 48 : g.tbsp != null ? g.tbsp / 3 : g.tsp;
  if (base == null) return out;
  out.tsp = g.tsp ?? base;
  out.tbsp = g.tbsp ?? base * 3;
  out.cup = g.cup ?? base * 48;
  return out;
}

/** g per ml for this food (explicit density > derived from a measured cup/tbsp/tsp > water). */
function densityOf(food: FoodItem | null | undefined): number {
  if (food?.densityGPerMl) return food.densityGPerMl;
  const m = tspTbspCupGrams(food);
  if (m.cup != null) return m.cup / VOLUME_ML.cup!;
  return 1;
}

/** Millilitres for a volume amount, or null when `unit` is not a volume unit. */
export function toMl(amount: number, unit: string | null): number | null {
  const c = unit ? normalizeUnit(unit) : null;
  const f = c ? VOLUME_ML[c] : undefined;
  if (f == null || !Number.isFinite(amount)) return null;
  return round2(amount * f);
}

/**
 * Convert an amount in `unit` to grams for `food`. Returns `null` when the weight cannot be determined
 * (unknown unit, or a count unit for a food with no known piece weight).
 * Volumes of unknown foods are treated as water (1 g/ml).
 */
export function toGrams(amount: number, unit: string | null, food?: FoodItem | null): number | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
  const c: CanonicalUnit | null = unit == null || unit === '' ? 'piece' : normalizeUnit(unit);
  if (!c) return null;

  const w = WEIGHT_G[c];
  if (w != null) return round2(amount * w);

  const ml = VOLUME_ML[c];
  if (ml != null) {
    if (c === 'tsp' || c === 'tbsp' || c === 'cup') {
      const direct = tspTbspCupGrams(food)[c];
      if (direct != null) return round2(amount * direct);
    }
    return round2(amount * ml * densityOf(food));
  }

  const g = food?.gramsPerUnit;
  switch (c) {
    case 'piece':
    case 'inch':
      return g?.piece != null ? round2(amount * g.piece) : null;
    case 'clove': {
      const per = g?.clove ?? g?.piece;
      return per != null ? round2(amount * per) : null;
    }
    case 'slice':
      return round2(amount * (g?.slice ?? DEFAULT_COUNT_GRAMS.slice!));
    case 'pinch':
      return round2(amount * (g?.pinch ?? DEFAULT_COUNT_GRAMS.pinch!));
    case 'bunch':
      return round2(amount * (g?.bunch ?? DEFAULT_COUNT_GRAMS.bunch!));
    case 'head':
      return round2(amount * (g?.piece ?? 400));
    case 'stalk':
      return round2(amount * (g?.piece ?? 40));
    case 'handful':
      return round2(amount * (food?.category === 'spice_herb' ? 15 : DEFAULT_COUNT_GRAMS.handful!));
    case 'can':
      // A can of legumes is quoted "drained": ~240 g of beans from a 400 g can.
      return round2(amount * (food?.category === 'legume' ? 240 : 400));
    case 'dozen':
      return g?.piece != null ? round2(amount * 12 * g.piece) : null;
    default: {
      const d = DEFAULT_COUNT_GRAMS[c];
      return d != null ? round2(amount * d) : null;
    }
  }
}

/** Convert between two units of the same kind (weight<->weight, volume<->volume, weight<->volume via the food). */
export function convertQuantity(amount: number, from: string, to: string, food?: FoodItem | null): number | null {
  const a = normalizeUnit(from);
  const b = normalizeUnit(to);
  if (!a || !b) return null;
  if (a === b) return amount;
  const grams = toGrams(amount, a, food);
  if (grams == null) return null;
  if (WEIGHT_G[b] != null) return round2(grams / WEIGHT_G[b]!);
  if (VOLUME_ML[b] != null) {
    if (b === 'tsp' || b === 'tbsp' || b === 'cup') {
      const per = tspTbspCupGrams(food)[b];
      if (per != null) return round2(grams / per);
    }
    return round2(grams / densityOf(food) / VOLUME_ML[b]!);
  }
  const per = toGrams(1, b, food);
  return per ? round2(grams / per) : null;
}

/** Human friendly weight: 1250 g -> { amount: 1.25, unit: 'kg' }, 80 g -> { amount: 80, unit: 'g' }. */
export function formatGrams(grams: number): { amount: number; unit: 'g' | 'kg' } {
  if (!Number.isFinite(grams) || grams < 0) return { amount: 0, unit: 'g' };
  if (grams >= 1000) return { amount: Math.round((grams / 1000) * 100) / 100, unit: 'kg' };
  return { amount: Math.round(grams * 10) / 10, unit: 'g' };
}
