/** Small, pure display helpers for the admin panel (no React, safe to unit test). */

export function formatCount(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString('en-IN') : '0';
}

/** INR with the rupee sign and Indian digit grouping: 125000 -> "₹1,25,000", 99.5 -> "₹99.50". */
export function formatInr(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  const fraction = Number.isInteger(v) ? 0 : 2;
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: fraction, maximumFractionDigits: 2 })}`;
}

/** `07 Dec 2026`; `fallback` for null / invalid input. */
export function formatDate(iso: string | null | undefined, fallback = '-'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** `07 Dec 2026, 14:05` (24 h). */
export function formatDateTime(iso: string | null | undefined, fallback = '-'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return `${formatDate(iso)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

/** `YYYY-MM-DD` (UTC day from the analytics API) -> `07 Dec`. */
export function formatDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

/** Shortens axis labels (ingredient names) without cutting the text mid-word where possible. */
export function shorten(text: string, max = 18): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/**
 * The only thing an `<img src>` in the admin panel may receive. Image URLs come from the database (user supplied), so a
 * value is accepted only when it is a plain https URL without credentials or an app-relative `/path`; anything else
 * (javascript:, data:, protocol-relative `//host`, malformed text) yields `undefined` and SmartImage shows its fallback.
 */
export function safeImageSrc(url: string | null | undefined): string | undefined {
  if (typeof url !== 'string') return undefined;
  const value = url.trim();
  if (!value) return undefined;
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
  } catch {
    /* not a URL */
  }
  return undefined;
}

/** The message of any thrown value, never the raw object. */
export function errorMessage(err: unknown, fallback = 'Something went wrong'): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
