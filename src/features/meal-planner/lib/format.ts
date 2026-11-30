/** Small client-safe formatting helpers. */
export const DAY_MS_CLIENT = 86_400_000;

export const inr = (n: number | undefined | null): string => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

export const kcal = (n: number | undefined | null): string => `${Math.round(Number(n) || 0).toLocaleString('en-IN')} kcal`;

/** Local calendar date as YYYY-MM-DD (the user's own timezone). */
export function localDateString(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shortDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export type Tone = 'good' | 'warn' | 'bad';
/** Budget gauge colour: green < 85 %, amber 85-100 %, red > 100 %. */
export function budgetTone(usedPct: number): Tone {
  return usedPct > 100 ? 'bad' : usedPct >= 85 ? 'warn' : 'good';
}
