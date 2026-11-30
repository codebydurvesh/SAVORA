/**
 * Sparse TF-IDF vectors + cosine similarity (pure, no I/O).
 *   idf(t) = ln((N+1)/(df+1)) + 1  (smoothed)      v_d = L2-normalise(termWeight * idf)
 * Build O(sum of doc sizes); cosine O(min(|a|,|b|)).
 */
export type SparseVec = Map<number, number>;

export interface TfidfIndex {
  /** term id -> term string */
  terms: string[];
  termId: Map<string, number>;
  idf: number[];
  vectors: Map<string, SparseVec>;
}

export function norm(v: SparseVec): number {
  let s = 0;
  for (const x of v.values()) s += x * x;
  return Math.sqrt(s);
}

export function normalize(v: SparseVec): SparseVec {
  const n = norm(v);
  if (n === 0) return new Map();
  const out: SparseVec = new Map();
  for (const [k, x] of v) out.set(k, x / n);
  return out;
}

export function dot(a: SparseVec, b: SparseVec): number {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let s = 0;
  for (const [k, x] of small) {
    const y = big.get(k);
    if (y !== undefined) s += x * y;
  }
  return s;
}

/** Cosine similarity of two sparse vectors (0 when either is empty). */
export function cosine(a: SparseVec, b: SparseVec): number {
  if (a.size === 0 || b.size === 0) return 0;
  const na = norm(a);
  const nb = norm(b);
  return na === 0 || nb === 0 ? 0 : dot(a, b) / (na * nb);
}

/** into += scale * v */
export function addScaled(into: SparseVec, v: SparseVec, scale: number): void {
  for (const [k, x] of v) into.set(k, (into.get(k) ?? 0) + x * scale);
}

export function buildTfidf(docs: { id: string; terms: Map<string, number> }[]): TfidfIndex {
  const termId = new Map<string, number>();
  const terms: string[] = [];
  const df: number[] = [];
  for (const d of docs) {
    for (const t of d.terms.keys()) {
      let id = termId.get(t);
      if (id === undefined) {
        id = terms.length;
        termId.set(t, id);
        terms.push(t);
        df.push(0);
      }
      df[id]++;
    }
  }
  const n = docs.length;
  const idf = df.map((c) => Math.log((n + 1) / (c + 1)) + 1);
  const vectors = new Map<string, SparseVec>();
  for (const d of docs) {
    const raw: SparseVec = new Map();
    for (const [t, w] of d.terms) {
      const id = termId.get(t)!;
      raw.set(id, w * idf[id]);
    }
    vectors.set(d.id, normalize(raw));
  }
  return { terms, termId, idf, vectors };
}

/** Projects ad-hoc weighted terms (e.g. a mood query or a cuisine prior) into the index space; unknown terms are ignored. */
export function vectorize(index: TfidfIndex, terms: Map<string, number>): SparseVec {
  const raw: SparseVec = new Map();
  for (const [t, w] of terms) {
    const id = index.termId.get(t);
    if (id !== undefined) raw.set(id, w * index.idf[id]);
  }
  return normalize(raw);
}

/** "food:paneer" -> "paneer", "cuisine:indian" -> "Indian", "flavor:spicy" -> "spicy". */
export function termLabel(term: string): string {
  const [kind, ...rest] = term.split(':');
  const body = rest.join(':').replace(/[-_]/g, ' ');
  return kind === 'cuisine' ? body.replace(/\b\w/g, (c) => c.toUpperCase()) : body;
}

/** Terms with the largest product a_t * b_t, most informative first. `kinds` limits the term prefixes considered. */
export function topSharedTerms(
  index: TfidfIndex,
  a: SparseVec,
  b: SparseVec,
  k: number,
  kinds: string[] = ['food', 'ing', 'flavor', 'cuisine', 'tag']
): string[] {
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  const scored: { term: string; s: number }[] = [];
  for (const [id, x] of small) {
    const y = big.get(id);
    if (y === undefined) continue;
    const term = index.terms[id];
    if (!kinds.includes(term.slice(0, term.indexOf(':')))) continue;
    scored.push({ term, s: x * y });
  }
  scored.sort((p, q) => q.s - p.s);
  const out: string[] = [];
  for (const { term } of scored) {
    const label = termLabel(term);
    if (!out.includes(label)) out.push(label);
    if (out.length >= k) break;
  }
  return out;
}
