/**
 * Ingredient lookup: free-text name  ->  FoodItem.
 *
 * Recipe ingredient names are messy ("2 large ripe Avocados", "Pancetta or bacon", "fresh cilantro", "panner",
 * "Brinjal / eggplant"). `findFood` resolves them with a cascade that goes from cheap and precise to
 * fuzzy and permissive, stopping at the first stage that produces a hit:
 *
 *  0. NORMALISE   lower-case, strip accents/punctuation/parentheses, then SINGULARISE every word with a small
 *                 rule set (berries->berry, tomatoes->tomato, leaves->leaf, olives->olive). The same
 *                 transformation is applied to the catalogue's ids, names and aliases when the index is built,
 *                 so "Green Onions" and the alias "green onion" meet at the same key.
 *  1. EXACT       hash lookup of the normalised phrase in the alias index (O(1)). Names/ids beat aliases when
 *                 two items claim a key (a test guarantees there are no such collisions).
 *  2. ALTERNATIVES "X or Y", "X / Y", "X and Y" -> resolve each part, first hit wins ("Pancetta or bacon",
 *                 "Salt and pepper" -> salt, "cilantro/coriander").
 *  3. NOISE-STRIP drop words that never change which food it is (fresh, large, ripe, chopped, to taste,
 *                 slices, wedges ...) and retry the exact lookup.
 *  4. LONGEST SUB-PHRASE  slide a window over the tokens, longest first ("boneless skinless chicken breast"
 *                 -> "chicken breast"). Single-word windows are only allowed on the LAST word (the head noun:
 *                 "mixed mushrooms" -> mushroom) and never for vague head nouns (sauce, paste, powder, cream,
 *                 butter, milk ...), so "almond butter" does not silently become dairy butter and "taco
 *                 shells" is not mistaken for something else.
 *  5. TOKEN OVERLAP  order-insensitive Dice coefficient between the query tokens and each catalogue key
 *                 ("oil olive", "powder chili"); needs >= 2 shared words and a score >= 0.67.
 *  6. SPELL-CORRECT  every query word that is not in the catalogue vocabulary is replaced by its nearest
 *                 vocabulary word (Levenshtein distance <= 1 for 5-6 letter words, <= 2 for longer ones, same first
 *                 letter) - "tomatoe", "brocoli", "panner", "cinamon" - and stages 1-5 are retried.
 *
 * Results (including misses) are memoised. Unknown foods return `null`; callers must treat that as "not in
 * the knowledge base" (it lowers nutrition coverage) rather than as an error.
 *
 * `searchFoods` is the autocomplete cousin: it scores every item against a partial query (exact > prefix >
 * substring > token overlap > typo) and returns the best `limit`.
 */
import { FOOD_CATALOG } from './catalog';
import type { FoodItem } from './types';

// ------------------------------------------------------------------------------------------------
// Normalisation
// ------------------------------------------------------------------------------------------------

/** Words that end in s/us/is but are already singular (or whose plural rules would mangle them). */
const KEEP_SINGULAR = new Set([
  'hummus', 'couscous', 'asparagus', 'molasses', 'lemongrass', 'swiss', 'watercress', 'citrus', 'bass', 'grits',
  'glass', 'cress', 'hibiscus', 'octopus', 'chaas', 'lassi', 'tahinis',
]);
const IES_TO_IE: Record<string, string> = {
  chilies: 'chili', cookies: 'cookie', brownies: 'brownie', smoothies: 'smoothie', pies: 'pie', veggies: 'veggie',
};
const VES_TO_F: Record<string, string> = {
  leaves: 'leaf', loaves: 'loaf', halves: 'half', calves: 'calf', knives: 'knife', shelves: 'shelf', wolves: 'wolf',
};
const OES_KEEP = new Set(['shoes', 'toes', 'oboes', 'canoes']);

/** Deterministic English singulariser for food words (see rules in the file header). */
export function singularize(word: string): string {
  const w = word;
  if (w.length <= 3 || KEEP_SINGULAR.has(w)) return w;
  if (IES_TO_IE[w]) return IES_TO_IE[w];
  if (/(ss|us|is)$/.test(w)) return w;
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y';
  if (w.endsWith('ves')) return VES_TO_F[w] ?? w.slice(0, -1);
  if (w.endsWith('oes') && !OES_KEEP.has(w)) return w.slice(0, -2);
  if (/(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}

/** Lower-case, accent-free, punctuation-free, singularised phrase. "Tomatoes (diced)" -> "tomato". */
export function normalizeName(input: string): string {
  if (typeof input !== 'string') return '';
  const s = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!s) return '';
  return s
    .split(' ')
    .filter(Boolean)
    .map(singularize)
    .join(' ');
}

const STOP_WORDS = new Set(['and', 'or', 'of', 'with', 'the', 'a', 'an', 'for', 'in', 'to']);

/** Words (already singular) that never change WHICH food an ingredient is. */
const NOISE = new Set([
  'fresh', 'freshly', 'large', 'small', 'medium', 'big', 'ripe', 'raw', 'organic', 'pure', 'homemade', 'good', 'quality',
  'chopped', 'diced', 'minced', 'sliced', 'grated', 'shredded', 'crushed', 'melted', 'softened', 'peeled', 'cubed',
  'finely', 'roughly', 'thinly', 'thickly', 'coarsely', 'frozen', 'thawed', 'seedless', 'skinless', 'boneless', 'lean',
  'optional', 'extra', 'whole', 'mixed',
  // forms / cuts
  'slice', 'wedge', 'ring', 'chunk', 'piece', 'cube', 'strip', 'floret', 'half', 'sprig', 'stalk', 'segment', 'spear', 'shred',
  'handful', 'bunch', 'cup', 'tbsp', 'tsp', 'gram', 'kg',
]);
/** Noise words that DO matter when the full phrase is a catalogue key ("whole wheat", "mixed berries") - handled by stage 1. */

/** Head nouns too vague to resolve a food on their own (guards against "almond butter" -> butter). */
const GENERIC_HEAD = new Set([
  'sauce', 'paste', 'powder', 'seed', 'mix', 'seasoning', 'dressing', 'juice', 'flake', 'extract', 'syrup', 'stock', 'broth',
  'leaf', 'flour', 'spice', 'blend', 'topping', 'filling', 'cube', 'steak', 'chop', 'cutlet', 'fillet', 'breast', 'cream',
  'butter', 'milk', 'water', 'pepper', 'root', 'bulb', 'pod', 'ball', 'dust', 'glaze',
]);

const TRAILING_PHRASES =
  /\b(to taste|as needed|as required|as desired|for (the )?(garnish|garnishing|topping|serving|frying|dusting|drizzling|greasing|coating|decoration|sprinkling))\b/g;

function tokens(phrase: string): string[] {
  return phrase ? phrase.split(' ').filter(Boolean) : [];
}

function stripNoise(norm: string): string {
  const cleaned = norm.replace(TRAILING_PHRASES, ' ');
  return tokens(cleaned)
    .filter((t) => !NOISE.has(t))
    .join(' ');
}

// ------------------------------------------------------------------------------------------------
// Levenshtein
// ------------------------------------------------------------------------------------------------

/** Classic edit distance with an optional early-exit bound (returns max+1 when the distance exceeds `max`). */
export function levenshtein(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;
  let prev = new Array<number>(lb + 1);
  let cur = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[lb];
}

// ------------------------------------------------------------------------------------------------
// Index (built lazily once)
// ------------------------------------------------------------------------------------------------

interface Entry {
  key: string;
  tokens: string[]; // stop words removed
  item: FoodItem;
  primary: boolean; // id or display name (vs alias)
}
interface Index {
  exact: Map<string, FoodItem>;
  /** order-insensitive key: sorted tokens -> item ("oil olive" finds "olive oil") */
  sig: Map<string, FoodItem>;
  entries: Entry[];
  vocab: Map<string, number>;
  collisions: { key: string; ids: string[] }[];
}

let INDEX: Index | null = null;

function buildIndex(): Index {
  const exact = new Map<string, FoodItem>();
  const sig = new Map<string, FoodItem>();
  const claims = new Map<string, Set<string>>();
  const entries: Entry[] = [];
  const vocab = new Map<string, number>();

  const add = (rawKey: string, item: FoodItem, primary: boolean) => {
    const key = normalizeName(rawKey);
    if (!key) return;
    const set = claims.get(key) ?? new Set<string>();
    set.add(item.id);
    claims.set(key, set);
    if (!exact.has(key)) {
      exact.set(key, item);
      const toks = tokens(key).filter((t) => !STOP_WORDS.has(t));
      entries.push({ key, tokens: toks, item, primary });
      if (toks.length >= 2) {
        const sk = [...toks].sort().join(" ");
        if (!sig.has(sk)) sig.set(sk, item);
      }
      for (const t of toks) vocab.set(t, (vocab.get(t) ?? 0) + 1);
    }
  };
  // Pass 1: ids + names win ties, pass 2: aliases.
  for (const item of FOOD_CATALOG) {
    add(item.id.replace(/_/g, ' '), item, true);
    add(item.name, item, true);
  }
  for (const item of FOOD_CATALOG) for (const a of item.aliases) add(a, item, false);

  const collisions = [...claims.entries()]
    .filter(([, ids]) => ids.size > 1)
    .map(([key, ids]) => ({ key, ids: [...ids] }));
  return { exact, sig, entries, vocab, collisions };
}

function index(): Index {
  return (INDEX ??= buildIndex());
}

/** Normalised keys claimed by more than one catalogue item (should always be empty; used by tests). */
export function getAliasCollisions(): { key: string; ids: string[] }[] {
  return index().collisions;
}

// ------------------------------------------------------------------------------------------------
// Resolution stages
// ------------------------------------------------------------------------------------------------

function lookupExact(key: string): FoodItem | null {
  return index().exact.get(key) ?? null;
}

/** Stage 4: longest sub-phrase, head-noun preference (see header). */
function lookupSubPhrase(toks: string[]): FoodItem | null {
  const n = toks.length;
  if (n < 2) return null;
  for (let len = n - 1; len >= 1; len--) {
    // rightmost window first: the head noun of an English noun phrase is last
    for (let i = n - len; i >= 0; i--) {
      if (len === 1 && i !== n - 1) continue;
      if (len === 1 && GENERIC_HEAD.has(toks[i])) continue;
      const hit = lookupExact(toks.slice(i, i + len).join(' '));
      if (hit) return hit;
    }
  }
  return null;
}

/** Stage 5: order-insensitive Dice overlap, needs >= 2 shared words. */
function lookupOverlap(toks: string[]): FoodItem | null {
  const q = [...new Set(toks.filter((t) => !STOP_WORDS.has(t)))];
  if (q.length < 2) return null;
  const qs = new Set(q);
  let best: { score: number; shared: number; len: number; item: FoodItem } | null = null;
  for (const e of index().entries) {
    if (e.tokens.length < 2) continue;
    let shared = 0;
    for (const t of e.tokens) if (qs.has(t)) shared++;
    if (shared < 2) continue;
    const score = (2 * shared) / (q.length + e.tokens.length);
    if (score < 0.67) continue;
    if (
      !best ||
      score > best.score ||
      (score === best.score && (shared > best.shared || (shared === best.shared && e.key.length < best.len)))
    ) {
      best = { score, shared, len: e.key.length, item: e.item };
    }
  }
  return best ? best.item : null;
}

/**
 * Edit-distance budget per word length. Two edits are only trusted from 7 letters up: on a 6-letter word they turn
 * unrelated names into catalogue words ("bhujia" -> "bhutta" -> sweet corn), which is worse than an honest miss.
 */
function maxTypos(len: number): number {
  if (len < 5) return 0;
  return len <= 6 ? 1 : 2;
}

/** Stage 6: replace unknown words by the nearest catalogue word. Returns null when nothing changed. */
function spellCorrect(toks: string[]): string[] | null {
  const { vocab } = index();
  let changed = false;
  const out = toks.map((t) => {
    if (vocab.has(t) || STOP_WORDS.has(t) || /\d/.test(t)) return t;
    const limit = maxTypos(t.length);
    if (limit === 0) return t;
    let best: string | null = null;
    let bestD = limit + 1;
    let bestFreq = -1;
    for (const [v, freq] of vocab) {
      if (v[0] !== t[0]) continue;
      if (Math.abs(v.length - t.length) > limit) continue;
      const d = levenshtein(t, v, limit);
      if (d < bestD || (d === bestD && freq > bestFreq)) {
        best = v;
        bestD = d;
        bestFreq = freq;
      }
    }
    if (best && bestD <= limit) {
      changed = true;
      return best;
    }
    return t;
  });
  return changed ? out : null;
}

function resolveTokens(norm: string, allowSpell: boolean): FoodItem | null {
  const direct = lookupExact(norm);
  if (direct) return direct;
  const stripped = stripNoise(norm);
  if (stripped && stripped !== norm) {
    const hit = lookupExact(stripped);
    if (hit) return hit;
  }
  const toks = tokens(stripped || norm);
  if (toks.length >= 2) {
    const reordered = index().sig.get([...toks.filter((t) => !STOP_WORDS.has(t))].sort().join(" "));
    if (reordered) return reordered;
  }
  const sub = lookupSubPhrase(toks);
  if (sub) return sub;
  const over = lookupOverlap(toks);
  if (over) return over;
  if (allowSpell) {
    const fixed = spellCorrect(toks);
    if (fixed) return resolveTokens(fixed.join(' '), false);
  }
  return null;
}

function splitAlternatives(raw: string): string[] {
  return raw
    .split(/\s+or\s+|\s+and\s+|\s*\/\s*|\s*&\s*|\s*\+\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolve(rawName: string): FoodItem | null {
  // "salt, to taste" / "onions, finely chopped": only the first comma segment names the food.
  const firstSegment = rawName.split(',')[0] ?? rawName;
  const norm = normalizeName(firstSegment);
  if (!norm) return null;

  const whole = lookupExact(norm);
  if (whole) return whole;

  const parts = splitAlternatives(firstSegment.replace(/\([^)]*\)/g, ' '));
  if (parts.length > 1) {
    for (const p of parts) {
      const hit = resolveTokens(normalizeName(p), true);
      if (hit) return hit;
    }
  }
  return resolveTokens(norm, true);
}

// ------------------------------------------------------------------------------------------------
// Public API
// ------------------------------------------------------------------------------------------------

const MEMO = new Map<string, FoodItem | null>();
const MEMO_LIMIT = 5000;

/**
 * Fuzzy lookup of a food by free-text name (see the stage list in the file header).
 * Never throws; returns `null` for unknown / empty input.
 */
export function findFood(name: string): FoodItem | null {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  if (!key || key.length > 200) return null;
  const cached = MEMO.get(key);
  if (cached !== undefined) return cached;
  let result: FoodItem | null = null;
  try {
    result = resolve(name);
  } catch {
    result = null;
  }
  if (MEMO.size >= MEMO_LIMIT) MEMO.clear();
  MEMO.set(key, result);
  return result;
}

/**
 * Autocomplete-style search. Scores every catalogue key against the query:
 * exact 100 > prefix of key 80 > prefix of a word 70 > substring 55 > token overlap (<= 50) > typo match 35,
 * keeps each item's best score and returns the top `limit` (default 8). Empty query -> [].
 */
export function searchFoods(q: string, limit = 8): FoodItem[] {
  if (typeof q !== 'string') return [];
  const norm = normalizeName(q);
  if (!norm) return [];
  const qToks = tokens(norm);
  const raw = q.toLowerCase().trim();
  const scores = new Map<string, { item: FoodItem; score: number }>();
  const bump = (item: FoodItem, score: number) => {
    const cur = scores.get(item.id);
    if (!cur || score > cur.score) scores.set(item.id, { item, score });
  };

  for (const e of index().entries) {
    let s = 0;
    if (e.key === norm) s = 100;
    else if (e.key.startsWith(norm) || e.key.startsWith(raw)) s = 80 - Math.min(15, e.key.length - norm.length);
    else if (qToks.every((qt) => e.key.split(' ').some((kt) => kt.startsWith(qt)))) s = 70 - Math.min(10, e.key.length - norm.length);
    else if (norm.length >= 3 && e.key.includes(norm)) s = 55;
    else if (qToks.length >= 2) {
      let shared = 0;
      for (const t of qToks) if (e.tokens.includes(t)) shared++;
      if (shared >= 1) s = (50 * (2 * shared)) / (qToks.length + e.tokens.length);
    }
    if (s > 0) bump(e.item, e.primary ? s : s - 1);
  }

  // Typo tolerance only when nothing matched well.
  const best = Math.max(0, ...[...scores.values()].map((v) => v.score));
  if (best < 55) {
    const fixed = spellCorrect(qToks);
    const hit = fixed ? resolveTokens(fixed.join(' '), false) : findFood(q);
    if (hit) bump(hit, 35);
  }

  return [...scores.values()]
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length)
    .slice(0, Math.max(0, limit))
    .map((v) => v.item);
}
