import { AISLE_ORDER, aisleRank } from './aisles';
import type { BaseUnit } from './types';
import { formatQuantity } from './units';

/** The subset of a list item the exporters (and the UI row) need. Works for DTOs and stored items alike. */
export interface ExportItem {
  name: string;
  quantity: number;
  unit: BaseUnit;
  aisle: string;
  checked: boolean;
  inPantry: boolean;
  unquantified: boolean;
  estimatedCost: number;
  notes?: string;
  pack?: { label: string; loose: boolean };
}

export interface ExportList {
  name: string;
  items: ExportItem[];
  totals: { estimatedCost: number };
}

/** What to buy, as a short human string: "2 x 500 ml", "~750 g loose", "to taste", "in pantry". */
export function describeBuy(item: ExportItem): string {
  if (item.inPantry) return 'in pantry';
  if (item.unquantified) return 'to taste';
  if (item.pack?.label) return item.pack.label;
  return formatQuantity(item.quantity, item.unit);
}

const inr = (n: number): string => `Rs ${Math.round(n)}`;

function grouped(items: ExportItem[]): [string, ExportItem[]][] {
  const buy = items.filter((i) => !i.inPantry);
  const map = new Map<string, ExportItem[]>();
  for (const i of buy) {
    const label = i.unquantified ? 'Check your staples' : i.aisle || 'Other';
    map.set(label, [...(map.get(label) ?? []), i]);
  }
  const rank = (label: string) => (label === 'Check your staples' ? AISLE_ORDER.length + 1 : aisleRank(label));
  return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
}

/** Plain text grouped by aisle (what "Copy" and the WhatsApp share send). */
export function toPlainText(list: ExportList): string {
  const lines = [`SAVORA shopping list: ${list.name}`, `Estimated total: ${inr(list.totals.estimatedCost)}`, ''];
  for (const [aisle, items] of grouped(list.items)) {
    lines.push(aisle.toUpperCase());
    for (const i of items) {
      const price = i.estimatedCost > 0 ? ` (${inr(i.estimatedCost)})` : '';
      lines.push(`${i.checked ? '[x]' : '[ ]'} ${i.name} - ${describeBuy(i)}${price}${i.notes ? ` | ${i.notes}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

/** CSV cell: quoted when needed; cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function csvCell(value: string | number | boolean): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(list: ExportList): string {
  const rows: (string | number | boolean)[][] = [['Aisle', 'Item', 'Buy', 'Needed', 'Estimated cost (INR)', 'Checked', 'In pantry', 'Notes']];
  for (const [aisle, items] of grouped(list.items)) {
    for (const i of items) {
      rows.push([aisle, i.name, describeBuy(i), i.unquantified ? '' : formatQuantity(i.quantity, i.unit), i.estimatedCost, i.checked ? 'yes' : 'no', 'no', i.notes ?? '']);
    }
  }
  for (const i of list.items.filter((x) => x.inPantry)) {
    rows.push([i.aisle, i.name, '', formatQuantity(i.quantity, i.unit), 0, i.checked ? 'yes' : 'no', 'yes', i.notes ?? '']);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

const WHATSAPP_MAX = 1800;

/** `wa.me` share link; long lists are cut on a line boundary with an "...and N more" tail. */
export function toWhatsAppUrl(text: string): string {
  let body = text;
  if (body.length > WHATSAPP_MAX) {
    const cut = body.slice(0, WHATSAPP_MAX);
    const kept = cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : WHATSAPP_MAX);
    const more = body.slice(kept.length).split('\n').filter((l) => l.trim()).length;
    body = `${kept}\n...and ${more} more`;
  }
  return `https://wa.me/?text=${encodeURIComponent(body)}`;
}
