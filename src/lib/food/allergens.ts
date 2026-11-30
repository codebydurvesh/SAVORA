/**
 * Allergen detection (EU-14 list) - the multi-layer engine of the dietary feature.
 *
 * Five evidence layers per ingredient, fused with a noisy-OR into one finding per (ingredient, allergen):
 *   1 catalog      the matched FoodItem's curated tags                         .97 (name/alias really in the text) or .60
 *   2 synonym      hidden-allergen dictionary: ghee, casein, maida, khoya ...   .97 / .90 ("implicit" products .4-.85)
 *   3 fuzzy        BK-tree typo correction ("peenut butter")                    capped at .69 (never "likely" on its own)
 *   4 additive     E-numbers / INS numbers (E220-E228 sulphites, E322 soy ...)
 *   5 cross_contact "may contain" / "traces of" / shared facility clauses       level "trace", never counted as an ingredient
 * Dictionary scans use a phrase trie with leftmost-longest matching, so false friends ("butter beans", "cream of
 * tartar", "peanut butter" for milk) are empty-payload phrases that simply consume the generic word.
 * "Chicken or tofu" style alternatives keep the finding but discount it (x0.6) when another option is free of it.
 *
 * Public contract (ARCHITECTURE section 7/7b): `detectAllergens(ings)` returns every allergen with confidence >= 0.4,
 * cross-contact excluded. `analyzeIngredients` exposes the full evidence for the dietary UI, the label scanner and
 * the safety score. Indexes are built lazily (this module is re-exported by `@/lib/food` and imported by `enrich`).
 */
import { ALLERGEN_IDS } from './types';
import type { AllergenId, FoodItem, ParsedIngredient } from './types';
import { FOOD_CATALOG } from './catalog';
import { findFood } from './lookup';
import { resolveIngredient } from './resolve';
import { ADDITIVE_RE, lookupAdditive } from '@/features/dietary/data/additives';
import type { Additive } from '@/features/dietary/data/additives';
import { DIET_LEXICON } from '@/features/dietary/data/diet-lexicon';
import { COMMON_WORDS, LEXICON } from '@/features/dietary/data/allergen-lexicon';
import type { LexGroup } from '@/features/dietary/data/allergen-lexicon';
import { BKTree, PhraseTrie, containsRun, normalize, phraseStems, tokenize } from '@/features/dietary/lib/matching';
import type { Token } from '@/features/dietary/lib/matching';

export const ALLERGEN_LABELS: Record<AllergenId, string> = {
  gluten: 'Gluten (wheat, barley, rye)',
  crustaceans: 'Crustaceans',
  eggs: 'Eggs',
  fish: 'Fish',
  peanuts: 'Peanuts',
  soy: 'Soy',
  milk: 'Milk / dairy',
  tree_nuts: 'Tree nuts',
  celery: 'Celery',
  mustard: 'Mustard',
  sesame: 'Sesame',
  sulphites: 'Sulphites',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
};

export type AllergenLevel = 'certain' | 'likely' | 'possible' | 'trace';
export type FindingLayer = 'catalog' | 'synonym' | 'implicit' | 'fuzzy' | 'additive' | 'cross_contact';

export const LAYER_LABEL: Record<FindingLayer, string> = {
  catalog: 'knowledge base',
  synonym: 'hidden-ingredient dictionary',
  implicit: 'typical recipe',
  fuzzy: 'typo match',
  additive: 'E-number',
  cross_contact: 'cross-contact',
};

export interface AllergenEvidence {
  layer: FindingLayer;
  matched: string;
  confidence: number;
  reason: string;
}

export interface AllergenFinding {
  allergen: AllergenId;
  /** display name of the ingredient the finding belongs to */
  ingredient: string;
  ingredientIndex: number;
  /** fused confidence 0..0.99 (trace findings: 0.6) */
  confidence: number;
  level: AllergenLevel;
  /** true when another "or" alternative of the same ingredient line is free of this allergen */
  alternative?: boolean;
  /** human explanation of the strongest evidence (+ how many other signals agree) */
  reason: string;
  evidence: AllergenEvidence[];
}

export interface AdditiveHit {
  code: string;
  name: string;
  note: string;
  ingredient: string;
  ingredientIndex: number;
  animal?: 'always' | 'maybe';
  meat?: boolean;
  intolerances?: string[];
}

export interface IngredientAnalysis {
  index: number;
  name: string;
  /** the raw text that was analysed */
  text: string;
  food: FoodItem | null;
  /** catalog food, dictionary phrase or additive recognised */
  recognized: boolean;
  /** number of "or" alternatives (1 = none) */
  alternatives: number;
  findings: AllergenFinding[];
  additives: AdditiveHit[];
}

export interface AllergenAnalysis {
  items: IngredientAnalysis[];
  findings: AllergenFinding[];
  /** strongest non-trace finding per allergen */
  byAllergen: Partial<Record<AllergenId, AllergenFinding>>;
  additives: AdditiveHit[];
  /** share of ingredient lines that were recognised (0..1) */
  recognition: number;
}

export const levelOf = (c: number): Exclude<AllergenLevel, 'trace'> | null => (c >= 0.9 ? 'certain' : c >= 0.7 ? 'likely' : c >= 0.4 ? 'possible' : null);
/** Minimum confidence for an allergen to be reported / stored on `Recipe.allergens`. */
export const MIN_CONFIDENCE = 0.4;
const TRACE_CONFIDENCE = 0.6;
const ALTERNATIVE_FACTOR = 0.6;
const FUZZY_CAP = 0.69;

const noisyOr = (cs: number[]): number => Math.min(0.99, 1 - cs.reduce((p, c) => p * (1 - c), 1));
const pct = (c: number) => `${Math.round(c * 100)}%`;

// ---------------------------------------------------------------------------------------------------------------------
// Lazy indexes
// ---------------------------------------------------------------------------------------------------------------------

interface Hit {
  groups: LexGroup[];
}
interface Engine {
  trie: PhraseTrie<Hit>;
  bk: BKTree;
  known: Set<string>;
}

let engine: Engine | null = null;

function getEngine(): Engine {
  if (engine) return engine;
  const byKey = new Map<string, LexGroup[]>();
  const vocab = new Set<string>();
  for (const group of LEXICON) {
    for (const term of group.terms) {
      const stems = phraseStems(term);
      if (stems.length === 0) continue;
      const key = stems.join(' ');
      const list = byKey.get(key);
      if (list) list.push(group);
      else byKey.set(key, [group]);
      for (const s of stems) if (s.length >= 5) vocab.add(s);
    }
  }
  for (const group of DIET_LEXICON) for (const term of group.terms) for (const s of phraseStems(term)) if (s.length >= 5) vocab.add(s);

  const trie = new PhraseTrie<Hit>();
  for (const [key, groups] of byKey) trie.insert(key.split(' '), { groups });

  const known = new Set<string>(vocab);
  for (const w of COMMON_WORDS) for (const s of phraseStems(w)) known.add(s);
  for (const food of FOOD_CATALOG) for (const n of [food.name, ...food.aliases]) for (const s of phraseStems(n)) known.add(s);

  const bk = new BKTree();
  for (const w of vocab) bk.add(w);
  engine = { trie, bk, known };
  return engine;
}

// ---------------------------------------------------------------------------------------------------------------------
// Text preparation
// ---------------------------------------------------------------------------------------------------------------------

const TRIGGER =
  /\b(?:(?:may|might|could|can)\s+(?:also\s+)?contain|contains?\s+traces?\s+of|traces?\s+of|(?:made|produced|manufactured|processed|packed|packaged|prepared)\s+(?:in|on)\b[^.;\n)]{0,50}?\b(?:facility|factory|kitchen|equipment|line|premises)\b(?:\s+(?:that|which|where))?(?:\s+also)?(?:\s+(?:handles?|processes?|uses?|produces?))?|shared\s+(?:equipment|facility|line)\s+with|not\s+suitable\s+for)/gi;

/** Split "may contain ..." clauses from the rest of the text. The clauses are blanked out of `main`. */
export function extractCrossContact(text: string): { main: string; clauses: string[] } {
  const clauses: string[] = [];
  let main = '';
  let last = 0;
  TRIGGER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TRIGGER.exec(text))) {
    const start = m.index;
    const clauseStart = start + m[0].length;
    const tail = text.slice(clauseStart);
    const end = tail.search(/[.;\n)]/);
    const clause = end === -1 ? tail : tail.slice(0, end);
    clauses.push(clause);
    main += text.slice(last, start) + ' ';
    last = clauseStart + clause.length;
    TRIGGER.lastIndex = last;
  }
  main += text.slice(last);
  return { main, clauses };
}

function splitAlternatives(text: string): string[] {
  const parts = text.split(/\s+or\s+|(?<=[a-z])\s*\/\s*(?=[a-z])/i).map((p) => p.trim());
  const withTokens = parts.filter((p) => tokenize(p).length > 0);
  return withTokens.length > 1 ? withTokens : [text];
}

/** Split an ingredient line into its "or" alternatives (returns the whole text when there are none). */
export const splitAlternativeParts = splitAlternatives;

interface Correction {
  index: number;
  from: string;
  to: string;
  dist: number;
}

/** Fuzzy layer: replace unknown tokens by the unique closest dictionary word (see file header for the guard rails). */
function correct(tokens: Token[]): { stems: string[]; corrections: Correction[] } {
  const { bk, known } = getEngine();
  const stems = tokens.map((t) => t.stem);
  const corrections: Correction[] = [];
  tokens.forEach((t, index) => {
    if (t.stem.length < 5 || known.has(t.stem)) return;
    const radius = t.stem.length <= 7 ? 1 : 2;
    const cands = bk.query(t.stem, radius).filter((c) => c.word[0] === t.stem[0]);
    if (cands.length === 0) return;
    const best = cands[0];
    if (cands.filter((c) => c.dist === best.dist).length !== 1) return; // ambiguous: stay silent
    stems[index] = best.word;
    corrections.push({ index, from: t.raw, to: best.word, dist: best.dist });
  });
  return { stems, corrections };
}

/** Free-from / vegan claims suppress the allergens they exclude ("dairy free butter", "eggless mayo", "vegan cheese"). */
function claimedFree(normalized: string): Set<AllergenId> {
  const out = new Set<AllergenId>();
  if (/\b(dairy|milk) free\b|\bnon dairy\b/.test(normalized)) out.add('milk');
  if (/\begg free\b|\beggless\b/.test(normalized)) out.add('eggs');
  if (/\bgluten free\b/.test(normalized)) out.add('gluten');
  if (/\bnut free\b/.test(normalized)) {
    out.add('tree_nuts');
    out.add('peanuts');
  }
  if (/\b(vegan|plant based)\b/.test(normalized)) for (const a of ['milk', 'eggs', 'fish', 'crustaceans', 'molluscs'] as const) out.add(a);
  return out;
}

function foodMatchConfidence(food: FoodItem, stems: string[]): number {
  for (const n of [food.name, ...food.aliases]) if (containsRun(stems, phraseStems(n))) return 0.97;
  return 0.6;
}

interface RawEvidence extends AllergenEvidence {
  allergen: AllergenId;
  part: number;
}

const toEvidence = (e: RawEvidence): AllergenEvidence => ({ layer: e.layer, matched: e.matched, confidence: e.confidence, reason: e.reason });

interface ScanResult {
  evidence: RawEvidence[];
  anyMatch: boolean;
}

/** Layers 2 + 3 over one text part. `skipDirect` ignores plain food words (catalogue spice mixes like "fish masala"). */
function scanPart(text: string, part: number, skipDirect: boolean): ScanResult {
  const { trie } = getEngine();
  const tokens = tokenize(text);
  const { stems, corrections } = correct(tokens);
  const claims = claimedFree(normalize(text));
  const evidence: RawEvidence[] = [];
  let anyMatch = false;
  for (const m of trie.scan(stems)) {
    anyMatch = true;
    const matched = tokens.slice(m.start, m.start + m.len).map((t) => t.raw).join(' ');
    const fixes = corrections.filter((c) => c.index >= m.start && c.index < m.start + m.len);
    for (const group of m.payload.groups) {
      if (skipDirect && group.kind === 'direct') continue;
      for (const { id, c } of group.a) {
        if (claims.has(id)) continue;
        const base = `"${fixes.length ? stems.slice(m.start, m.start + m.len).join(' ') : matched}" ${group.why}`;
        if (fixes.length) {
          const worst = Math.max(...fixes.map((f) => f.dist));
          const cc = Math.min(FUZZY_CAP, c * (worst === 1 ? 0.72 : 0.6));
          const typo = fixes.map((f) => `"${f.from}" looks like "${f.to}"`).join(', ');
          evidence.push({ allergen: id, part, layer: 'fuzzy', matched, confidence: cc, reason: `${typo} (edit distance ${worst}): ${base}` });
        } else {
          evidence.push({ allergen: id, part, layer: group.kind === 'implicit' ? 'implicit' : 'synonym', matched, confidence: c, reason: base });
        }
      }
    }
  }
  return { evidence, anyMatch };
}

function scanAdditives(text: string): { rest: string; hits: Additive[] } {
  const hits: Additive[] = [];
  const rest = text.replace(ADDITIVE_RE, (whole, num: string) => {
    const a = lookupAdditive(num);
    if (!a) return whole;
    hits.push({ ...a, code: `E${num}` === a.code ? a.code : `E${num}` });
    return ' ';
  });
  return { rest, hits };
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-ingredient analysis
// ---------------------------------------------------------------------------------------------------------------------

function analyzeOne(input: string | ParsedIngredient, index: number): IngredientAnalysis | null {
  const r = resolveIngredient(input);
  if (!r) return null;
  const rawText = String(r.parsed.raw || r.name || '');
  const name = r.name;

  const { main, clauses } = extractCrossContact(rawText);
  const { rest, hits: addHits } = scanAdditives(main);
  const parts = splitAlternatives(rest);
  const single = parts.length === 1;

  const evidence: RawEvidence[] = [];
  // an E-number counts as understood even when it is not in the table; so does a line made only of known words
  let recognized = addHits.length > 0 || /\b(?:e|ins)[\s-]?\d{3,4}/i.test(main);

  parts.forEach((p, i) => {
    // r.food was resolved from the WHOLE line; re-resolve when clauses / additives / alternatives changed the text.
    const relookup = !single || clauses.length > 0 || addHits.length > 0;
    const words = tokenize(p).map((t) => t.raw).join(' ');
    const food = relookup ? (words ? findFood(words) : null) : r.food;
    const stems = tokenize(p).map((t) => t.stem);
    const claims = claimedFree(normalize(p));
    const conf = food ? foodMatchConfidence(food, stems) : 0;
    const skipDirect = !!food && conf >= 0.97 && food.category === 'spice_herb';
    const scan = scanPart(p, i, skipDirect);
    if (scan.anyMatch) recognized = true;
    else if (stems.length > 0 && stems.every((st) => getEngine().known.has(st))) recognized = true;
    if (food) {
      recognized = true;
      // An approximate catalogue match (token overlap) is only trusted when the dictionary has nothing to say:
      // "gram flour (besan)" must not inherit gluten from a loosely matched "wheat flour".
      if (conf >= 0.97 || !scan.anyMatch) {
        for (const id of food.allergens) {
          if (claims.has(id)) continue;
          evidence.push({
            allergen: id,
            part: i,
            layer: 'catalog',
            matched: food.name,
            confidence: conf,
            reason: `${food.name} is tagged ${ALLERGEN_LABELS[id].toLowerCase()} in the knowledge base${conf < 0.97 ? ' (approximate match)' : ''}`,
          });
        }
      }
    }
    evidence.push(...scan.evidence);
  });

  const traceEvidence: RawEvidence[] = [];
  for (const clause of clauses) {
    for (const piece of clause.split(/,|;|:|\band\b|\bor\b|&|\//i)) {
      if (tokenize(piece).length === 0) continue;
      for (const e of scanPart(piece, 0, false).evidence) {
        traceEvidence.push({ ...e, layer: 'cross_contact', confidence: TRACE_CONFIDENCE, reason: `label says it may contain ${ALLERGEN_LABELS[e.allergen].toLowerCase()} ("${e.matched}")` });
      }
    }
  }
  for (const a of addHits) {
    for (const al of a.allergens ?? []) {
      evidence.push({ allergen: al.id, part: 0, layer: 'additive', matched: a.code, confidence: al.c, reason: `${a.code} (${a.name}): ${a.note}` });
    }
  }

  // ---- fuse per allergen
  const findings: AllergenFinding[] = [];
  for (const id of ALLERGEN_IDS) {
    let ev = evidence.filter((e) => e.allergen === id);
    // A typo is ONE signal: the catalogue's approximate match and the fuzzy layer would double-count it.
    if (ev.some((e) => e.layer === 'fuzzy')) ev = ev.filter((e) => !(e.layer === 'catalog' && e.confidence < 0.97));
    if (ev.length > 0) {
      let c = noisyOr(ev.map((e) => e.confidence));
      const withAllergen = new Set(ev.map((e) => e.part)).size;
      const alternative = parts.length > 1 && withAllergen < parts.length;
      if (alternative) c *= ALTERNATIVE_FACTOR;
      const level = levelOf(c);
      if (level) {
        const primary = ev.reduce((a, b) => (b.confidence > a.confidence ? b : a));
        const extra = ev.length - 1;
        findings.push({
          allergen: id,
          ingredient: name,
          ingredientIndex: index,
          confidence: Math.round(c * 100) / 100,
          level,
          ...(alternative ? { alternative: true } : {}),
          reason: `${primary.reason}${extra > 0 ? ` (+${extra} more signal${extra > 1 ? 's' : ''})` : ''}`,
          evidence: ev.map(toEvidence).sort((x, y) => y.confidence - x.confidence),
        });
        continue;
      }
    }
    const tr = traceEvidence.filter((e) => e.allergen === id);
    if (tr.length > 0) {
      findings.push({
        allergen: id,
        ingredient: name,
        ingredientIndex: index,
        confidence: TRACE_CONFIDENCE,
        level: 'trace',
        reason: tr[0].reason,
        evidence: tr.map(toEvidence),
      });
    }
  }

  const additives: AdditiveHit[] = addHits.map((a) => ({
    code: a.code,
    name: a.name,
    note: a.note,
    ingredient: name,
    ingredientIndex: index,
    animal: a.animal,
    meat: a.meat,
    intolerances: a.intolerances,
  }));

  return { index, name, text: rawText, food: r.food, recognized, alternatives: parts.length, findings, additives };
}

/** Full evidence for a list of ingredient lines (strings or parsed ingredients). Never throws. O(I * n * L). */
export function analyzeIngredients(ings: Array<string | ParsedIngredient>): AllergenAnalysis {
  const items: IngredientAnalysis[] = [];
  (Array.isArray(ings) ? ings : []).forEach((ing, i) => {
    try {
      const a = analyzeOne(ing, i);
      if (a) items.push(a);
    } catch {
      /* skip unparseable entries */
    }
  });
  const findings = items.flatMap((i) => i.findings);
  const byAllergen: AllergenAnalysis['byAllergen'] = {};
  for (const f of findings) {
    if (f.level === 'trace') continue;
    const cur = byAllergen[f.allergen];
    if (!cur || f.confidence > cur.confidence) byAllergen[f.allergen] = f;
  }
  const additives = items.flatMap((i) => i.additives);
  const recognition = items.length === 0 ? 0 : items.filter((i) => i.recognized).length / items.length;
  return { items, findings, byAllergen, additives, recognition };
}

/** Detect allergens in ingredient lines. Contract: ids in canonical order, every allergen with confidence >= 0.4, cross-contact excluded. */
export function detectAllergens(ings: Array<string | ParsedIngredient>): {
  allergens: AllergenId[];
  hits: { allergen: AllergenId; ingredient: string; reason: string }[];
} {
  const { findings } = analyzeIngredients(ings);
  const real = findings.filter((f) => f.level !== 'trace' && f.confidence >= MIN_CONFIDENCE);
  const found = new Set(real.map((f) => f.allergen));
  const hits = real
    .map((f) => ({
      allergen: f.allergen,
      ingredient: f.ingredient,
      reason: `${LAYER_LABEL[f.evidence[0]?.layer ?? 'catalog']}: ${f.reason} (${pct(f.confidence)})`,
    }))
    .sort((x, y) => ALLERGEN_IDS.indexOf(x.allergen) - ALLERGEN_IDS.indexOf(y.allergen));
  return { allergens: ALLERGEN_IDS.filter((a) => found.has(a)), hits };
}

/** Exposed for tests / the complexity claim: BK-tree size and distance evaluations of the last fuzzy query. */
export function fuzzyIndexStats(): { vocabulary: number; lastQueryVisited: number } {
  const e = getEngine();
  return { vocabulary: e.bk.size, lastQueryVisited: e.bk.lastVisited };
}

/** True once the lazy indexes exist (tests assert that importing the module builds nothing). */
export function isEngineBuilt(): boolean {
  return engine !== null;
}

/** Words an LLM uses instead of the EU-14 ids ("wheat", "dairy", "soya", "tree nuts", "shellfish", "sulfites" ...). */
const ALLERGEN_ALIASES: Record<string, AllergenId> = {
  wheat: 'gluten', barley: 'gluten', rye: 'gluten', oats: 'gluten', cereals_containing_gluten: 'gluten',
  crustacean: 'crustaceans', shellfish: 'crustaceans', shrimp: 'crustaceans', prawn: 'crustaceans', prawns: 'crustaceans',
  egg: 'eggs', peanut: 'peanuts', groundnut: 'peanuts', groundnuts: 'peanuts',
  soya: 'soy', soybean: 'soy', soybeans: 'soy', soya_beans: 'soy',
  dairy: 'milk', lactose: 'milk', milk_products: 'milk',
  nuts: 'tree_nuts', nut: 'tree_nuts', tree_nut: 'tree_nuts', treenuts: 'tree_nuts',
  sulphite: 'sulphites', sulfite: 'sulphites', sulfites: 'sulphites', sulphur_dioxide: 'sulphites',
  mollusc: 'molluscs', mollusk: 'molluscs', mollusks: 'molluscs', sesame_seeds: 'sesame',
};

/** Maps an allergen id or a common alias to the canonical EU-14 id; `undefined` when the word is not an allergen. Pure. */
export function allergenIdFromWord(word: unknown): AllergenId | undefined {
  const k = String(word ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  return (ALLERGEN_IDS as readonly string[]).includes(k) ? (k as AllergenId) : ALLERGEN_ALIASES[k];
}
