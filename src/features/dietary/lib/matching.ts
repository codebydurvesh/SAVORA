/**
 * Text-matching primitives of the dietary engine. Pure, dependency-free, isomorphic.
 *
 *  - normalize / tokenize / stem        O(len)      canonical token stream (quantities and units dropped)
 *  - PhraseTrie                         O(n * L)    leftmost-longest phrase scan, independent of dictionary size
 *  - BKTree + osaDistance               ~O(D^a)     typo correction with a bounded Damerau (OSA) edit distance
 *  - containsRun                        O(n * m)    contiguous token-run containment (dislikes, catalogue names)
 *
 * Dictionary phrases and ingredient text are reduced by the SAME functions, so "Cookies", "cookie" and "COOKIES" meet.
 */

/** Unit words are dropped only right after a number ("200 gram paneer" but NOT "gram flour"). */
const UNIT_WORDS = new Set([
  'g', 'gm', 'gms', 'gram', 'grams', 'kg', 'kgs', 'kilo', 'kilos', 'mg', 'ml', 'l', 'litre', 'litres', 'liter', 'liters',
  'cup', 'cups', 'tbsp', 'tbs', 'tablespoon', 'tablespoons', 'tsp', 'teaspoon', 'teaspoons', 'pinch', 'dash', 'handful',
  'can', 'cans', 'tin', 'tins', 'clove', 'cloves', 'piece', 'pieces', 'slice', 'slices', 'bunch', 'oz', 'lb', 'lbs',
  'pack', 'packet', 'sachet',
]);
/** Filler words that carry no food meaning. */
const FILLER_WORDS = new Set(['large', 'medium', 'small', 'few', 'some', 'about', 'approx']);

/** NFKD, strip marks, lower-case, `&` -> and, apostrophes dropped, everything non-alphanumeric -> space. */
export function normalize(input: string): string {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Light stemmer used on BOTH sides of every dictionary lookup: plural stripping (eggs -> egg, berries -> berry,
 * tomatoes -> tomato, peaches -> peach) and ie/y unification (cookie, cookies -> cooky). Words of 3 letters or fewer
 * are never touched. It only has to be consistent, not linguistically correct.
 */
export function stem(token: string): string {
  let t = token;
  if (t.length <= 3) return t;
  if (/ies$/.test(t) && t.length > 4) t = `${t.slice(0, -3)}y`;
  else if (/(ch|sh|x|z|ss|o)es$/.test(t)) t = t.slice(0, -2);
  else if (/s$/.test(t) && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
  if (/ie$/.test(t) && t.length > 4) t = `${t.slice(0, -2)}y`;
  return t;
}

export interface Token {
  /** normalised, un-stemmed word (used when showing what matched) */
  raw: string;
  /** stemmed form (used for matching) */
  stem: string;
}

/** Normalised tokens without numbers and unit words; keeps `of` ("cream of tartar"). */
export function tokenize(input: string): Token[] {
  const out: Token[] = [];
  let prevNumeric = false;
  for (const raw of normalize(input).split(' ')) {
    if (!raw) continue;
    const numeric = /^\d/.test(raw);
    const drop = numeric || FILLER_WORDS.has(raw) || (prevNumeric && UNIT_WORDS.has(raw));
    prevNumeric = numeric || (prevNumeric && UNIT_WORDS.has(raw)); // "1 can 400 g tin chickpeas" chains
    if (drop) continue;
    out.push({ raw, stem: stem(raw) });
  }
  return out;
}

/** Tokens of a dictionary phrase (stems only). */
export function phraseStems(phrase: string): string[] {
  return tokenize(phrase).map((t) => t.stem);
}

/** Does `tokens` contain `phrase` as a contiguous run? O(n * m). */
export function containsRun(tokens: string[], phrase: string[]): boolean {
  if (phrase.length === 0 || phrase.length > tokens.length) return false;
  for (let i = 0; i + phrase.length <= tokens.length; i++) {
    let j = 0;
    while (j < phrase.length && tokens[i + j] === phrase[j]) j++;
    if (j === phrase.length) return true;
  }
  return false;
}

/** Escape user input for use inside a RegExp. */
export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------------------------------------------------
// Phrase trie, leftmost-longest
// ---------------------------------------------------------------------------------------------------------------------

interface TrieNode<T> {
  children: Map<string, TrieNode<T>>;
  payload?: T;
}

export class PhraseTrie<T> {
  private readonly root: TrieNode<T> = { children: new Map() };
  size = 0;

  /** Insert a phrase (already stemmed tokens). Later inserts of the same phrase win. */
  insert(tokens: string[], payload: T): void {
    if (tokens.length === 0) return;
    let node = this.root;
    for (const t of tokens) {
      let next = node.children.get(t);
      if (!next) {
        next = { children: new Map() };
        node.children.set(t, next);
      }
      node = next;
    }
    if (node.payload === undefined) this.size++;
    node.payload = payload;
  }

  /** Longest phrase that starts at `tokens[i]`: walks at most L edges. */
  longestAt(tokens: string[], i: number): { len: number; payload: T } | null {
    let node = this.root;
    let best: { len: number; payload: T } | null = null;
    for (let k = i; k < tokens.length; k++) {
      const next = node.children.get(tokens[k]);
      if (!next) break;
      node = next;
      if (node.payload !== undefined) best = { len: k - i + 1, payload: node.payload };
    }
    return best;
  }

  /**
   * Non-overlapping leftmost-longest scan: at each position take the longest phrase and CONSUME its tokens.
   * Consuming is what makes false friends work: "peanut butter" swallows "butter".
   */
  scan(tokens: string[]): { start: number; len: number; payload: T }[] {
    const out: { start: number; len: number; payload: T }[] = [];
    let i = 0;
    while (i < tokens.length) {
      const m = this.longestAt(tokens, i);
      if (m) {
        out.push({ start: i, len: m.len, payload: m.payload });
        i += m.len;
      } else {
        i++;
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Bounded Damerau-Levenshtein (optimal string alignment) + BK-tree
// ---------------------------------------------------------------------------------------------------------------------

/** OSA distance with an early exit: returns `max + 1` as soon as the distance is known to exceed `max`. O(max * min(|a|,|b|)). */
export function osaDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;
  let prev2: number[] = [];
  let prev: number[] = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[lb] > max ? max + 1 : prev[lb];
}

interface BKNode {
  word: string;
  children: Map<number, BKNode>;
}

/** Burkhard-Keller tree over a vocabulary; `query` visits only the branches the triangle inequality cannot exclude. */
export class BKTree {
  private root: BKNode | null = null;
  size = 0;
  /** distance evaluations of the last query (exposed for tests / the complexity claim) */
  lastVisited = 0;

  add(word: string): void {
    if (!this.root) {
      this.root = { word, children: new Map() };
      this.size = 1;
      return;
    }
    let node = this.root;
    for (;;) {
      const d = osaDistance(word, node.word);
      if (d === 0) return;
      const child = node.children.get(d);
      if (!child) {
        node.children.set(d, { word, children: new Map() });
        this.size++;
        return;
      }
      node = child;
    }
  }

  query(word: string, maxDist: number): { word: string; dist: number }[] {
    this.lastVisited = 0;
    const out: { word: string; dist: number }[] = [];
    if (!this.root) return out;
    const stack: BKNode[] = [this.root];
    while (stack.length) {
      const node = stack.pop() as BKNode;
      this.lastVisited++;
      const d = osaDistance(word, node.word);
      if (d <= maxDist) out.push({ word: node.word, dist: d });
      for (const [edge, child] of node.children) {
        if (edge >= d - maxDist && edge <= d + maxDist) stack.push(child);
      }
    }
    return out.sort((x, y) => x.dist - y.dist || (x.word < y.word ? -1 : 1));
  }
}
