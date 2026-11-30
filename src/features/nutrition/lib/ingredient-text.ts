/**
 * Free-text ingredient list -> clean lines (the part FOUND's `parseIngredientLine` does not do).
 *
 *  - strips bullets / numbering / control characters, caps lengths (120 chars per line, 40 lines)
 *  - newline separated text is authoritative; a single-line list is split on `,` `;` and ` and ` ONLY where the
 *    next segment starts with a quantity ("2 eggs, 1 cup milk, 100g flour" -> 3 lines, but
 *    "1 cup onions, finely chopped" stays one line)
 *  - drops section headers ("For the sauce:") and blank lines
 * O(n) in the text length.
 */

export const MAX_LINES = 40;
export const MAX_LINE_CHARS = 120;

const QTY_START =
  /^(?:\d|[½⅓⅔¼¾⅕⅛]|\.\d|an?\s|one\b|two\b|three\b|four\b|five\b|six\b|half\b|quarter\b|couple\b|few\b|pinch\b|dash\b|handful\b|some\b)/i;

/** Remove control characters (keep \n / \t), collapse spaces. */
function sanitize(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\xa0/g, ' ').replace(/\r/g, '');
}

function stripBullet(line: string): string {
  return line
    .replace(/^\s*(?:[-*•·▪►◦○●]+|\d{1,2}[.)])\s+(?=\S)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "For the sauce:" / "INGREDIENTS" / "Marinade:" */
function isHeader(line: string): boolean {
  if (/[:：]\s*$/.test(line) && !/\d/.test(line)) return true;
  const words = line.split(/\s+/);
  return words.length <= 3 && /^[A-Z][A-Z\s&]+$/.test(line) && !/\d/.test(line);
}

function splitInline(line: string): string[] {
  const parts = line.split(/\s*[,;]\s*|\s+and\s+(?=\S)/i);
  if (parts.length <= 1) return [line];
  const out: string[] = [];
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    if (out.length === 0 || QTY_START.test(p)) out.push(p);
    else out[out.length - 1] = `${out[out.length - 1]}, ${p}`; // preparation tail ("finely chopped")
  }
  return out;
}

export function splitIngredientText(text: string): string[] {
  if (typeof text !== 'string') return [];
  const clean = sanitize(text).slice(0, 8000);
  const rawLines = clean.split('\n');
  const multiline = rawLines.filter((l) => l.trim()).length > 1;

  const out: string[] = [];
  for (const raw of rawLines) {
    const line = stripBullet(raw);
    if (!line || isHeader(line)) continue;
    const pieces = multiline ? [line] : splitInline(line);
    for (const piece of pieces) {
      const p = piece.trim().slice(0, MAX_LINE_CHARS);
      if (p.length >= 2) out.push(p);
      if (out.length >= MAX_LINES) return out;
    }
  }
  return out;
}

/** True when a line says the ingredient is optional (counted at half weight in coverage). */
export function isOptionalLine(line: string): boolean {
  return /\b(optional|for (the )?(garnish|garnishing|topping|decoration|serving))\b/i.test(line);
}
