/** Tiny ANSI helpers (no dependencies). Colours switch off when stdout is not a TTY or NO_COLOR is set. */

const ESC = '\u001b[';

let enabled = !!process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') enabled = true;

export function setColorEnabled(value: boolean): void {
  enabled = value;
}
export function colorEnabled(): boolean {
  return enabled;
}

function wrap(open: string, close: string) {
  return (text: string): string => (enabled ? `${ESC}${open}m${text}${ESC}${close}m` : text);
}

export const bold = wrap('1', '22');
export const dim = wrap('2', '22');
export const italic = wrap('3', '23');
export const red = wrap('31', '39');
export const green = wrap('32', '39');
export const yellow = wrap('33', '39');
export const blue = wrap('34', '39');
export const magenta = wrap('35', '39');
export const cyan = wrap('36', '39');
export const gray = wrap('90', '39');
export const bgRed = wrap('41;97', '49;39');
export const bgGreen = wrap('42;30', '49;39');
export const bgYellow = wrap('43;30', '49;39');
export const bgBlue = wrap('44;97', '49;39');

const ANSI_RE = /\u001b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

export function visibleLength(text: string): number {
  return stripAnsi(text).length;
}

export function padEnd(text: string, width: number): string {
  const len = visibleLength(text);
  return len >= width ? text : text + ' '.repeat(width - len);
}

export function truncate(text: string, max: number): string {
  const plain = stripAnsi(text);
  if (plain.length <= max) return text;
  return plain.slice(0, Math.max(0, max - 1)) + '~';
}

export function verdictColor(verdict: string): (text: string) => string {
  switch (verdict) {
    case 'BLOCKED':
      return green;
    case 'MITIGATED':
      return cyan;
    case 'VULNERABLE':
      return red;
    case 'INCONCLUSIVE':
      return yellow;
    default:
      return gray;
  }
}

export function verdictBadge(verdict: string): string {
  const text = ` ${verdict} `;
  switch (verdict) {
    case 'BLOCKED':
      return bgGreen(text);
    case 'MITIGATED':
      return bgBlue(text);
    case 'VULNERABLE':
      return bgRed(text);
    case 'INCONCLUSIVE':
      return bgYellow(text);
    default:
      return gray(text);
  }
}

/** Boxed lines, used for the disclaimer and the final summary. */
export function box(lines: readonly string[], colour: (t: string) => string = (t) => t, minWidth = 0): string {
  const width = Math.max(minWidth, ...lines.map(visibleLength));
  const top = colour(`+${'-'.repeat(width + 2)}+`);
  const body = lines.map((l) => `${colour('|')} ${padEnd(l, width)} ${colour('|')}`);
  return [top, ...body, top].join('\n');
}

export interface Column {
  header: string;
  width: number;
}

/** Plain-ASCII table (works in every Windows console code page). Cells may contain ANSI colour codes. */
export function table(columns: readonly Column[], rows: readonly (readonly string[])[]): string {
  const line = `+${columns.map((c) => '-'.repeat(c.width + 2)).join('+')}+`;
  const fmt = (cells: readonly string[]) =>
    `|${columns.map((c, i) => ` ${padEnd(truncate(cells[i] ?? '', c.width), c.width)} `).join('|')}|`;
  return [line, fmt(columns.map((c) => bold(c.header))), line, ...rows.map(fmt), line].join('\n');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
