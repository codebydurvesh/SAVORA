/**
 * BM25 retrieval over the local cooking knowledge base (technique glossary, doneness FAQ, substitution table and, server side,
 * storage tips from the food catalogue). One index, two consumers: the rules engine answers from the top hit when the AI is
 * unavailable, and the prompt builder injects the top hits as grounded <facts> for the LLM.
 *
 *   score(q, d) = sum over query terms t of  idf(t) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * |d| / avgdl)),  k1 = 1.2, b = 0.75
 *
 * Index build O(total tokens); query O(|q| * avg postings) through an inverted index. Tokens are lower-cased, accent-folded,
 * stop-worded and lightly stemmed (-ing/-ed/-es/-s); queries are expanded with a small synonym table.
 */
import { DONENESS } from '../data/doneness';
import { GLOSSARY } from '../data/glossary';
import { SUBSTITUTIONS } from '../data/substitutions';
import { fold } from './glossaryMatcher';

export type KnowledgeKind = 'glossary' | 'doneness' | 'substitution' | 'storage';

export interface KnowledgeDoc {
  id: string;
  kind: KnowledgeKind;
  title: string;
  /** the answer text shown to the user */
  text: string;
  /** extra words that should make the doc findable */
  extra?: string;
}

const STOP = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'it', 'its', 'this', 'that', 'do', 'does', 'did', 'i', 'my', 'me',
  'you', 'your', 'can', 'could', 'should', 'would', 'how', 'what', 'when', 'why', 'which', 'with', 'at', 'as', 'by', 'if', 'so', 'than', 'then', 'there', 'about',
  'know', 'tell', 'please', 'much', 'many', 'get', 'got', 'use', 'make', 'will', 'just', 'any', 'some',
]);

const SYNONYMS: string[][] = [
  ['done', 'ready', 'cooked', 'doneness', 'finished'],
  ['swap', 'substitute', 'replace', 'instead', 'alternative', 'replacement'],
  ['leftover', 'store', 'storage', 'keep', 'fridge', 'refrigerate', 'last'],
  ['temperature', 'temp', 'degrees', 'celsius', 'fahrenheit', 'hot'],
  ['safe', 'safety', 'spoil', 'bacteria'],
  ['yoghurt', 'yogurt', 'curd', 'dahi'],
  ['chilli', 'chili'],
  ['coriander', 'cilantro'],
  ['aubergine', 'eggplant', 'brinjal'],
  ['mince', 'ground', 'keema'],
  ['thicken', 'thick', 'reduce'],
  ['soft', 'tender', 'mushy'],
  ['burn', 'burnt', 'burned', 'scorched'],
  ['technique', 'mean', 'meaning', 'definition', 'explain'],
];
const SYN_MAP = new Map<string, string[]>();
for (const group of SYNONYMS) for (const w of group) SYN_MAP.set(stem(w), group.map(stem));

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ied')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokenize(text: string): string[] {
  return fold(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t && !STOP.has(t))
    .map(stem);
}

export interface KnowledgeIndex {
  docs: KnowledgeDoc[];
  postings: Map<string, Map<number, number>>;
  lengths: number[];
  avgLen: number;
}

export function buildIndex(docs: KnowledgeDoc[]): KnowledgeIndex {
  const postings = new Map<string, Map<number, number>>();
  const lengths: number[] = [];
  docs.forEach((d, i) => {
    // the title counts double: it is the strongest signal
    const toks = [...tokenize(d.title), ...tokenize(d.title), ...tokenize(d.text), ...tokenize(d.extra ?? '')];
    lengths.push(toks.length);
    for (const t of toks) {
      let m = postings.get(t);
      if (!m) postings.set(t, (m = new Map()));
      m.set(i, (m.get(i) ?? 0) + 1);
    }
  });
  const avgLen = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
  return { docs, postings, lengths, avgLen };
}

const K1 = 1.2;
const B = 0.75;

export interface Hit {
  doc: KnowledgeDoc;
  score: number;
}

/** Top-k docs for a free-text query (optionally limited to some kinds). Empty / stop-word-only queries return []. */
export function search(index: KnowledgeIndex, query: string, k = 3, kinds?: KnowledgeKind[]): Hit[] {
  const base = tokenize(query);
  if (base.length === 0) return [];
  const terms = new Set<string>();
  for (const t of base) {
    terms.add(t);
    for (const s of SYN_MAP.get(t) ?? []) terms.add(s);
  }
  const N = index.docs.length;
  const scores = new Map<number, number>();
  for (const t of terms) {
    const post = index.postings.get(t);
    if (!post) continue;
    const idf = Math.log(1 + (N - post.size + 0.5) / (post.size + 0.5));
    // original query terms count fully, synonym expansions at 60%
    const weight = base.includes(t) ? 1 : 0.6;
    for (const [di, tf] of post) {
      if (kinds && !kinds.includes(index.docs[di].kind)) continue;
      const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + (B * index.lengths[di]) / index.avgLen));
      scores.set(di, (scores.get(di) ?? 0) + idf * norm * weight);
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([di, score]) => ({ doc: index.docs[di], score }));
}

// ---------------------------------------------------------------------------------------------------------------------
// The default corpora
// ---------------------------------------------------------------------------------------------------------------------

export function baseDocs(): KnowledgeDoc[] {
  const docs: KnowledgeDoc[] = [];
  for (const g of GLOSSARY) {
    docs.push({ id: `glossary:${g.id}`, kind: 'glossary', title: g.term, text: g.definition, extra: (g.aliases ?? []).join(' ') });
  }
  for (const d of DONENESS) {
    docs.push({ id: `doneness:${d.id}`, kind: 'doneness', title: d.subject, text: d.answer, extra: d.keywords.join(' ') });
  }
  for (const s of SUBSTITUTIONS) {
    docs.push({
      id: `substitution:${s.id}`,
      kind: 'substitution',
      title: `Substitute for ${s.ingredient}`,
      text: s.options.map((o) => `${o.name} (${o.ratio})`).join('; '),
      extra: s.aliases.join(' '),
    });
  }
  return docs;
}

let cached: KnowledgeIndex | null = null;
/** Index over glossary + doneness + substitutions (small enough to ship to the browser). */
export function getBaseIndex(): KnowledgeIndex {
  return (cached ??= buildIndex(baseDocs()));
}

/** Score above which a hit is considered a real answer (tuned on the test queries). */
export const MIN_ANSWER_SCORE = 2.2;
