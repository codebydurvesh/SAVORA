/**
 * Packaged-food label parser: ingredient list (nested parentheses), allergy statements, highlighting. Pure, O(len).
 *
 *   "Chocolate (sugar, cocoa mass, emulsifier (soy lecithin E322)), milk powder (12%). Contains: milk. May contain nuts."
 *   -> items: Chocolate | sugar (parent Chocolate) | cocoa mass | emulsifier | soy lecithin E322 (parent emulsifier) | milk powder
 *   -> statements: ["Contains: milk", "May contain nuts"]
 * Statements are analysed too ("may contain" clauses become cross-contact findings, "contains" lines positive ones).
 */
const MAX_LEN = 4000;
const MAX_ITEMS = 150;
const MAX_DEPTH = 6;

/** Strip control characters, collapse whitespace, cap the length. */
export function sanitizeLabel(text: string): string {
  return String(text ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_LEN);
}

export interface LabelItem {
  text: string;
  parent?: string;
}

export interface ParsedLabel {
  items: LabelItem[];
  /** sentences after the ingredient list: allergy advice, "may contain", facility notes */
  statements: string[];
}

const CUT = /\b(?:allergy advice|allergen information|allergen advice|may contain|might contain|manufactured (?:in|on)|produced (?:in|on)|processed (?:in|on)|nutrition(?:al)? (?:information|facts)|best before|store in|storage)\b|\b(?:contains|allergens?)\s*:/i;
const HEAD = /^\s*(?:ingredients?|contents?|composition)\s*[:\-]\s*/i;

/** Split at depth-0 commas / semicolons / sentence dots; brackets nest up to MAX_DEPTH (runaway input stays bounded). */
function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') depth = Math.min(MAX_DEPTH, depth + 1);
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    const dotSplit = ch === '.' && !/\d/.test(text[i - 1] ?? '') && !/\d/.test(text[i + 1] ?? '') && (i + 1 >= text.length || /\s/.test(text[i + 1]));
    if (depth === 0 && (ch === ',' || ch === ';' || dotSplit)) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function cleanItem(s: string): string {
  return s
    .replace(/\(\s*\d+(?:[.,]\d+)?\s*%?\s*\)/g, ' ') // (12%)
    .replace(/\b\d+(?:[.,]\d+)?\s*%/g, ' ')
    .replace(/^[A-Za-z][A-Za-z ]{1,30}:\s+/, '') // "Masala sachet: spices"
    .replace(/\s+/g, ' ')
    .trim();
}

function flatten(pieces: string[], parent: string | undefined, depth: number, out: LabelItem[]): void {
  for (const piece of pieces) {
    if (out.length >= MAX_ITEMS) return;
    const open = piece.search(/[([]/);
    if (open === -1 || depth >= MAX_DEPTH) {
      const text = cleanItem(piece);
      if (/[a-z]/i.test(text)) out.push({ text, ...(parent ? { parent } : {}) });
      continue;
    }
    // find the bracket that closes the first opener
    let d = 0;
    let close = -1;
    for (let i = open; i < piece.length; i++) {
      if (piece[i] === '(' || piece[i] === '[') d++;
      else if (piece[i] === ')' || piece[i] === ']') {
        d--;
        if (d === 0) {
          close = i;
          break;
        }
      }
    }
    const head = cleanItem(piece.slice(0, open));
    const inner = piece.slice(open + 1, close === -1 ? piece.length : close);
    const after = close === -1 ? '' : cleanItem(piece.slice(close + 1));
    if (/[a-z]/i.test(head)) out.push({ text: head, ...(parent ? { parent } : {}) });
    const innerPieces = splitTopLevel(inner);
    flatten(innerPieces, /[a-z]/i.test(head) ? head : parent, depth + 1, out);
    if (/[a-z]/i.test(after)) out.push({ text: after, ...(parent ? { parent } : {}) });
  }
}

export function parseLabel(raw: string): ParsedLabel {
  const text = sanitizeLabel(raw);
  const headMatch = text.match(HEAD);
  const body = headMatch ? text.slice(headMatch[0].length) : text;
  const cut = body.search(CUT);
  const ingText = cut === -1 ? body : body.slice(0, cut);
  const tail = cut === -1 ? '' : body.slice(cut);

  const items: LabelItem[] = [];
  flatten(splitTopLevel(ingText), undefined, 0, items);
  const statements = tail
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[a-z]/i.test(s))
    .slice(0, 12);
  return { items, statements };
}

/** Split `text` into segments, marking case-insensitive occurrences of any needle. React-safe (no HTML). */
export function highlightSegments(text: string, needles: string[]): { text: string; hit: boolean }[] {
  const words = Array.from(new Set(needles.map((n) => n.trim()).filter((n) => n.length >= 3))).slice(0, 40);
  if (!words.length || !text) return [{ text, hit: false }];
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text
    .split(re)
    .filter((s) => s !== '')
    .map((s) => ({ text: s, hit: words.some((w) => w.toLowerCase() === s.toLowerCase()) }));
}
