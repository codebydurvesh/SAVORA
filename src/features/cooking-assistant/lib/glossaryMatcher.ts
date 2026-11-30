/**
 * Aho-Corasick glossary highlighter.
 *
 * Patterns = every glossary term / alias (or the entry's `patterns`) plus generated inflections (-s, -es, -ed, -d, -ing,
 * y->ied/ies, drop-e + ing, short CVC doubling: char -> charred). All patterns and the scanned text are folded to lowercase
 * ASCII with a strictly 1:1 per-character map, so "sautéed" matches "saute..." AND match offsets index the ORIGINAL string.
 *
 *   build  O(sum of pattern lengths)   scan  O(n + matches)   resolve  O(m log m)
 *
 * Matches are then filtered by word boundaries and the entry's `guard`, resolved leftmost-longest, and only the first occurrence
 * of each term per text is kept (tooltips on every "simmer" would be noise).
 */
import { GLOSSARY, type GlossaryEntry } from '../data/glossary';

/** 1:1 fold: lowercase and strip the accent of every UTF-16 unit (length is preserved). */
export function foldChar(c: string): string {
  const n = c.normalize('NFD').charAt(0).toLowerCase();
  return n || c;
}
export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += foldChar(s[i]);
  return out;
}

function variants(p: string): string[] {
  const out = new Set<string>([p, `${p}s`, `${p}es`, `${p}ed`, `${p}d`, `${p}ing`]);
  if (p.endsWith('e')) out.add(`${p.slice(0, -1)}ing`);
  if (/[^aeiou]y$/.test(p)) {
    out.add(`${p.slice(0, -1)}ies`);
    out.add(`${p.slice(0, -1)}ied`);
  }
  if (p.length <= 4 && /[^aeiou][aeiou][^aeiouwxy]$/.test(p)) {
    out.add(`${p}${p.slice(-1)}ed`);
    out.add(`${p}${p.slice(-1)}ing`);
  }
  return [...out];
}

interface Node {
  next: Map<string, number>;
  fail: number;
  out: number[]; // pattern indexes ending here
}

export interface Automaton {
  nodes: Node[];
  patterns: { text: string; entry: number }[];
  entries: GlossaryEntry[];
}

export function buildAutomaton(entries: GlossaryEntry[] = GLOSSARY): Automaton {
  const nodes: Node[] = [{ next: new Map(), fail: 0, out: [] }];
  const patterns: Automaton['patterns'] = [];
  entries.forEach((e, ei) => {
    const base = (e.patterns ?? [e.term.replace(/\s*\(.*\)$/, ''), ...(e.aliases ?? [])]).map(fold);
    const all = new Set<string>();
    for (const b of base) for (const v of variants(b)) all.add(v);
    for (const text of all) {
      const idx = patterns.push({ text, entry: ei }) - 1;
      let cur = 0;
      for (const ch of text) {
        let nxt = nodes[cur].next.get(ch);
        if (nxt === undefined) {
          nxt = nodes.push({ next: new Map(), fail: 0, out: [] }) - 1;
          nodes[cur].next.set(ch, nxt);
        }
        cur = nxt;
      }
      nodes[cur].out.push(idx);
    }
  });
  // BFS to compute fail links
  const queue: number[] = [];
  for (const child of nodes[0].next.values()) queue.push(child);
  while (queue.length) {
    const u = queue.shift()!;
    for (const [ch, v] of nodes[u].next) {
      let f = nodes[u].fail;
      while (f !== 0 && !nodes[f].next.has(ch)) f = nodes[f].fail;
      const target = nodes[f].next.get(ch);
      nodes[v].fail = target !== undefined && target !== v ? target : 0;
      nodes[v].out = nodes[v].out.concat(nodes[nodes[v].fail].out);
      queue.push(v);
    }
  }
  return { nodes, patterns, entries };
}

let defaultAutomaton: Automaton | null = null;
function automaton(): Automaton {
  return (defaultAutomaton ??= buildAutomaton());
}

export interface TermMatch {
  start: number;
  end: number;
  termId: string;
}

const isWordChar = (c: string | undefined) => !!c && /[a-z0-9]/.test(c);

/** All glossary matches in `text`: boundary-checked, guarded, leftmost-longest, first occurrence per term. */
export function findTerms(text: string, ac: Automaton = automaton()): TermMatch[] {
  if (!text) return [];
  const folded = fold(text);
  const raw: { start: number; end: number; entry: number }[] = [];
  let state = 0;
  for (let i = 0; i < folded.length; i++) {
    const ch = folded[i];
    while (state !== 0 && !ac.nodes[state].next.has(ch)) state = ac.nodes[state].fail;
    state = ac.nodes[state].next.get(ch) ?? 0;
    for (const pi of ac.nodes[state].out) {
      const p = ac.patterns[pi];
      const start = i - p.text.length + 1;
      const end = i + 1;
      if (isWordChar(folded[start - 1]) || isWordChar(folded[end])) continue;
      const guard = ac.entries[p.entry].guard;
      if (guard && !guard.test(folded.slice(start, end + 24))) continue;
      raw.push({ start, end, entry: p.entry });
    }
  }
  raw.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const result: TermMatch[] = [];
  const seen = new Set<number>();
  let lastEnd = -1;
  for (const m of raw) {
    if (m.start < lastEnd) continue; // overlaps a longer/earlier match
    lastEnd = m.end;
    if (seen.has(m.entry)) continue;
    seen.add(m.entry);
    result.push({ start: m.start, end: m.end, termId: ac.entries[m.entry].id });
  }
  return result;
}

export type Segment = { text: string; termId?: string };

/** Split text into plain / term segments (render as React nodes; never as HTML). */
export function segmentText(text: string, ac?: Automaton): Segment[] {
  const matches = findTerms(text, ac);
  if (matches.length === 0) return [{ text }];
  const out: Segment[] = [];
  let pos = 0;
  for (const m of matches) {
    if (m.start > pos) out.push({ text: text.slice(pos, m.start) });
    out.push({ text: text.slice(m.start, m.end), termId: m.termId });
    pos = m.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}

const BY_ID = new Map(GLOSSARY.map((g) => [g.id, g]));
export function getGlossaryEntry(id: string): GlossaryEntry | undefined {
  return BY_ID.get(id);
}
